/**
 * A股交易时段工具类
 *
 * 功能：
 *   StockMarket.isTradingTime([now])          — 当前是否在交易时段
 *   StockMarket.isInTradingWindow([now])      — 是否在交易窗口期（含收盘后缓冲，供心跳系统）
 *   StockMarket.isDataFresh(update)          — 数据是否仍有效（以当天为参照）
 *   StockMarket.isHoliday(date)               — 是否为非交易日
 *   StockMarket.isTradingDay(date)            — 是否为交易日
 *   StockMarket.getPrevTradingDay(date)       — 上一个交易日
 *   StockMarket.tick.on(fn)                  — 订阅心跳回调
 *   StockMarket.tick.start([interval])        — 启动心跳循环
 *   StockMarket.tick.off(fn)                 — 取消订阅
 *   StockMarket.tick.stop()                  — 停止心跳
 *   StockMarket.isSameDay(d1, d2)            — 判断两个日期是否为同一天
 *   StockMarket.getCurrentTradingDate([now]) — 获取当前应引用的交易日（yyyy-MM-dd）
 *
 * 节假日判断策略：
 *   1. 周末 → 直接判定
 *   2. 硬编码列表（2024-2025，兜底）
 *   3. timor.tech 免费 API（2026+，异步查询）
 *   4. API 失败 → 假定为交易日（宁可交易不放假）
 */
class StockMarket {

  /** @private 节假日缓存 Map<"YYYY-MM-DD", boolean> */
  static #cache = new Map();

  /** @private 硬编码节假日（仅覆盖已知年份，API 兜底未知年份） */
  static #HOLIDAYS = new Set([
    // 2024
    '2024-01-01',
    '2024-02-12','2024-02-13','2024-02-14','2024-02-15','2024-02-16',
    '2024-04-04','2024-04-05',
    '2024-05-01','2024-05-02','2024-05-03',
    '2024-06-10',
    '2024-09-15','2024-09-16','2024-09-17',
    '2024-10-01','2024-10-02','2024-10-03','2024-10-04','2024-10-07',
    // 2025
    '2025-01-01',
    '2025-01-28','2025-01-29','2025-01-30','2025-01-31',
    '2025-02-01','2025-02-02','2025-02-03','2025-02-04',
    '2025-04-04','2025-04-05','2025-04-06',
    '2025-05-01','2025-05-02','2025-05-03','2025-05-04','2025-05-05',
    '2025-05-31','2025-06-01','2025-06-02',
    '2025-10-01','2025-10-02','2025-10-03','2025-10-04',
    '2025-10-05','2025-10-06','2025-10-07','2025-10-08',
  ]);

  /**
   * 判断某天是否为 A 股非交易日（周末或法定节假日）。
   * @param {Date|string} date
   * @returns {Promise<boolean>} true=非交易日
   */
  static async isHoliday(date) {
    date = new Date(date);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const key = `${y}-${m}-${d}`;

    // 1. 周末
    if (date.getDay() === 0 || date.getDay() === 6) return true;

    // 2. 缓存命中
    if (this.#cache.has(key)) return this.#cache.get(key);

    // 3. 硬编码兜底
    if (this.#HOLIDAYS.has(key)) {
      this.#cache.set(key, true);
      return true;
    }

    // 4. 调 API
    try {
      const res = await fetch(`https://timor.tech/api/holiday/info/${key}`);
      const json = await res.json();
      const result = json.holiday?.holiday === true;
      this.#cache.set(key, result);
      return result;
    } catch {
      this.#cache.set(key, false);
      return false;
    }
  }

  /**
   * 判断当前时间是否在 A 股交易时段。
   * @param {Date|string} [now=new Date()]
   * @returns {Promise<boolean>}
   */
  static async isTradingTime(now) {
    now = now ? new Date(now) : new Date();

    if (await this.isHoliday(now)) return false;

    const t = now.getHours() * 100 + now.getMinutes();
    // 集合竞价 9:15-9:25 → 可委托
    // 连续竞价 9:30-11:30
    // 连续竞价 13:00-15:00
    return (t >= 915 && t <= 925) ||
           (t >= 930 && t <= 1130) ||
           (t >= 1300 && t <= 1500);
  }

  /**
   * 判断当前时间是否在"交易窗口期"内（含收盘后缓冲时间）。
   * 用于心跳系统，让 fire() 在收盘后仍能执行一段时间，捕获收盘数据。
   *
   * 时段：
   *   9:15~11:40  — 上午盘 + 10分钟缓冲
   *   13:00~15:10 — 下午盘 + 10分钟缓冲
   *
   * @param {Date|string} [now=new Date()]
   * @returns {Promise<boolean>}
   */
  static async isInTradingWindow(now) {
    now = now ? new Date(now) : new Date();
    if (!(await this.isTradingDay(now))) return false;
    const t = now.getHours() * 100 + now.getMinutes();
    return (t >= 915 && t <= 1140) ||
           (t >= 1300 && t <= 1510);
  }

  /**
   * 判断某天是否为交易日。
   * @param {Date|string} date
   * @returns {Promise<boolean>}
   */
  static async isTradingDay(date) {
    date = new Date(date);
    return !(await this.isHoliday(date));
  }

  /**
   * 获取上一个交易日。
   * @param {Date|string} date
   * @returns {Promise<Date>}
   */
  static async getPrevTradingDay(date) {
    date = new Date(date);
    date.setDate(date.getDate() - 1);
    while (!(await this.isTradingDay(date))) {
      date.setDate(date.getDate() - 1);
    }
    return date;
  }

  /**
   * 判断两个日期是否在同一天（仅比较年/月/日）。
   * @param {Date|string} d1
   * @param {Date|string} d2
   * @returns {boolean}
   */
  static isSameDay(d1, d2) {
    d1 = new Date(d1);
    d2 = new Date(d2);
    return d1.getFullYear() === d2.getFullYear() &&
           d1.getMonth() === d2.getMonth() &&
           d1.getDate() === d2.getDate();
  }

  /**
   * 判断数据是否仍为最新（基于更新时间，以当天为参照，无需传 now）。
   *
   * 规则：
   *   updateTime 在上一交易日 15:00 前                → true
   *   updateTime 在上一交易日 15:00 后 ~ 今日 9:30 前  → false
   *   updateTime 在今日 9:30 及之后：
   *     今日是交易日 且 updateTime 在交易时间内 → true
   *     否则（今日非交易日 / 不在交易时间内）   → false
   *
   * @param {Date|string} updateTime - 数据更新时间
   * @returns {Promise<boolean>}
   */
  static async isDataFresh(updateTime) {
    updateTime = new Date(updateTime);
    const today = new Date();
    const upMin = updateTime.getHours() * 100 + updateTime.getMinutes();
    const prevDay = await this.getPrevTradingDay(today);

    // 上一交易日 15:00 前 → 有效
    if (this.isSameDay(updateTime, prevDay) && upMin <= 1500) return true;

    // 今日 9:30 及之后
    if (this.isSameDay(updateTime, today) && upMin >= 930) {
      // 今日非交易日 → 无效
      if (!(await this.isTradingDay(today))) return false;
      // 今日是交易日 → 交易时间内有效
      return await this.isTradingTime(updateTime);
    }

    // 其余（上一交易日 15:00 后、今日 9:30 前、更早日期）→ 无效
    return false;
  }

  /**
   * 获取当前应引用的交易日。
   *
   * 规则：
   *   交易日 09:30 前 → 上一个交易日
   *   交易日 09:30 后 → 当天
   *   非交易日       → 上一个交易日
   *
   * @param {Date|string} [now=new Date()]
   * @returns {Promise<string>} yyyy-MM-dd
   *
   * @example
   * await StockMarket.getCurrentTradingDate();           // "2025-04-11"
   * await StockMarket.getCurrentTradingDate('2025-04-12 08:00'); // 周六 → 上一交易日
   */
  static async getCurrentTradingDate(now) {
    now = now ? new Date(now) : new Date();

    if (!(await this.isTradingDay(now))) {
      // 非交易日 → 上一个交易日
      const prev = await this.getPrevTradingDay(now);
      return this._formatDate(prev);
    }

    // 交易日：09:30 前 → 上一个交易日，否则 → 当天
    if (now.getHours() * 100 + now.getMinutes() < 930) {
      const prev = await this.getPrevTradingDay(now);
      return this._formatDate(prev);
    }

    return this._formatDate(now);
  }

  /** @private 将 Date 格式化为 yyyy-MM-dd */
  static _formatDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  /**
   * 交易时段心跳系统。
   *
   * 自动跟随 A 股交易窗口期（含收盘后缓冲），按固定节拍执行所有已订阅的回调。
   * 交易窗口期：9:15~11:40（上午+10分钟缓冲）、13:00~15:10（下午+10分钟缓冲）
   * 非窗口期每 60 秒检查一次是否进入下一交易日。
   * 跨页面刷新通过 localStorage 持久化上次执行时间，尊重间隔。
   *
   * @example
   * const unsub = StockMarket.tick.on(fetchKline);
   * StockMarket.tick.start(30000);
   * StockMarket.tick.off(fetchKline);
   * StockMarket.tick.stop();
   */
  static tick = (() => {
    const fns = new Set();
    let active = false;
    let lastRun = 0;
    let interval = 30000;

    async function fire(fireTime) {
      for (const fn of fns) {
        try { await fn(fireTime); } catch { /* 单个失败不影响其他 */ }
      }
    }

    async function loop() {
      while (active) {
        try {
          if (await StockMarket.isInTradingWindow()) {
            const now = Date.now();
            const elapsed = now - lastRun;
            if (elapsed >= interval) {
              await fire(new Date(lastRun || now));
              lastRun = Date.now();
              try { localStorage?.setItem?.('__stockTickLastRun', String(lastRun)); } catch {}
              await StockMarket._sleep(interval);
            } else {
              await StockMarket._sleep(interval - elapsed);
            }
          } else {
            await StockMarket._sleep(60000);
          }
        } catch {
          await StockMarket._sleep(60000);
        }
      }
    }

    return {
      /**
       * 订阅心跳回调。
       * @param {Function} fn
       * @returns {Function} 取消订阅函数
       */
      on(fn) {
        fns.add(fn);
        return () => fns.delete(fn);
      },

      /**
       * 取消订阅。
       * @param {Function} fn
       */
      off(fn) { fns.delete(fn); },

      /**
       * 启动心跳。
       * 多次调用只会启动一个循环，自动忽略。
       * @param {number} [ms=30000] 执行间隔（毫秒）
       */
      start(ms = 30000) {
        if (active) return;
        interval = ms;
        active = true;
        const stored = (typeof localStorage !== 'undefined' && +localStorage.getItem('__stockTickLastRun')) || 0;
        lastRun = stored === 0 ? 0 : stored;
        // 如果已过期,把 lastRun 拉到过期点,让 loop 第一轮 await 回来后
        // 自然进入 elapsed >= interval → await fire() 分支(此时 fns 已就绪)
        const now = Date.now();
        if (lastRun > 0 && now - lastRun >= interval) {
          lastRun = now - interval;
        }
        loop().catch(e => { /* loop 内部有 try-catch，此处仅兜底 */ });
      },

      /** 停止心跳。 */
      stop() { active = false; },
    };
  })();

  /** @private */
  static _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

/**
 * 固定容量时间缓存
 *
 * 以时间为 key 存储值，超出容量时自动淘汰最早添加的条目。
 * 适用于缓存不同时间点的数据快照，防止无限增长。
 *
 * 传入第二个参数作为初始默认值映射对象，构建时直接写入缓存（受容量限制）。
 * toObject() 返回当前缓存中的所有条目。
 *
 * @example
 * // 纯淘汰缓存
 * const cache = new TimeCache(3);
 * cache.set('09:30', { price: 3200 });
 * cache.set('10:00', { price: 3210 });
 * cache.set('10:30', { price: 3220 });
 * cache.set('11:00', { price: 3230 }); // 淘汰 09:30
 * cache.get('09:30'); // undefined
 * cache.size; // 3
 *
 * @example
 * // 传入初始默认值，toObject() 直接取缓存
 * const slots = new TimeCache(3, {
 *   '09:30': { price: 0, volume: 0 },
 *   '10:30': { price: 0, volume: 0 },
 *   '14:00': { price: 0, volume: 0 },
 * });
 * slots.size; // 3
 * slots.set('09:30', { price: 3200, volume: 100 });
 * slots.toObject();
 * // { '09:30': { price: 3200, volume: 100 },
 * //   '10:30': { price: 0, volume: 0 },
 * //   '14:00': { price: 0, volume: 0 } }
 */
export class TimeCache {
  /** @private */
  #map = new Map();

  /**
   * @param {number} [maxSize=3]  最大条目数，默认 3
   * @param {Object} [defaults]   初始预置的 key-value 映射对象
   *     - 例如：{ '09:30': {...}, '10:30': {...} }
   *     - 构建时直接写入缓存，超出 maxSize 会淘汰最早添加的
   */
  constructor(maxSize = 3, defaults = {}) {
    if (typeof maxSize !== 'number' || maxSize < 1) {
      throw new TypeError('maxSize 必须是 >= 1 的数字');
    }
    /** 最大条目数（可动态调整） */
    this.maxSize = maxSize;

    // 预置初始值：按 key 时间升序写入缓存（受容量限制）
    // 最早的 key 先写入，超出容量时先淘汰最早的
    for (const key of Object.keys(defaults).sort()) {
      this.set(key, defaults[key]);
    }
  }

  /**
   * 添加或更新一个时间 key 对应的值。
   * 当达到 maxSize 时，淘汰最早添加的条目。
   * @param {string} key    时间 key（例如 "09:30"）
   * @param {*}      value  任意值
   */
  set(key, value) {
    if (this.#map.has(key)) {
      this.#map.delete(key);
    } else if (this.#map.size >= this.maxSize) {
      const oldestKey = this.#map.keys().next().value;
      this.#map.delete(oldestKey);
    }
    this.#map.set(key, value);
  }

  /**
   * 读取指定时间 key 的值。
   * @param {string} key
   * @returns {*|undefined}
   */
  get(key) {
    return this.#map.get(key);
  }

  /**
   * 获取当前缓存中所有值，以时间为 key 的对象形式返回。
   *
   * @returns {Object<string, *>} 例如 { '09:30': {...}, '10:30': {...} }
   *
   * @example
   * const slots = new TimeCache(3, { '09:30': { price: 0 } });
   * slots.set('09:30', { price: 3200 });
   * slots.toObject();
   * // { '09:30': { price: 3200 } }
   */
  toObject() {
    return Object.fromEntries(this.#map);
  }

  /**
   * 判断某时间 key 是否存在。
   * @param {string} key
   * @returns {boolean}
   */
  has(key) {
    return this.#map.has(key);
  }

  /**
   * 删除指定条目。
   * @param {string} key
   * @returns {boolean} 是否成功删除
   */
  delete(key) {
    return this.#map.delete(key);
  }

  /** 清空所有条目。 */
  clear() {
    this.#map.clear();
  }

  /** @returns {number} 当前条目数 */
  get size() {
    return this.#map.size;
  }

  /**
   * 返回所有条目迭代器（按插入顺序）。
   * @returns {IterableIterator<[string, *]>}
   */
  entries() {
    return this.#map.entries();
  }

  /**
   * 返回所有 key（时间）数组（按插入顺序）。
   * @returns {string[]}
   */
  keys() {
    return [...this.#map.keys()];
  }
}

/**
 * 从对象中提取最近 N 个时间 key 的键值对组成新对象。
 *
 * @param {Object} obj         源对象（key 为 yyyy-MM-dd 格式日期字符串）
 * @param {number} [n=3]       取最近几个，默认 3
 * @returns {Object} 新对象，包含最近 N 个时间 key 的键值对
 *
 * @example
 * const data = {
 *   '2025-04-08': { temp: 20 },
 *   '2025-04-09': { temp: 21 },
 *   '2025-04-10': { temp: 22 },
 *   '2025-04-11': { temp: 24 },
 * };
 * getLatest(data);
 * // { '2025-04-09': { temp: 21 },
 * //   '2025-04-10': { temp: 22 },
 * //   '2025-04-11': { temp: 24 } }
 */
export function getLatest(obj, n = 3) {
  return Object.keys(obj)
    .sort()
    .slice(-n)
    .reduce((acc, key) => {
      acc[key] = obj[key];
      return acc;
    }, {});
}

/**
 * 汇总多只基金的持仓数据，按股票代码聚合权重。
 *
 * 输入每只基金的持仓列表，输出每只股票的：
 *   - 总权重（各基金占比之和）
 *   - 持有基金数
 *   - 平均权重
 *   - 涉及基金列表
 *
 * @param {Array<{fundCode: string, holdings: Array<{code:string, name:string, pct:number}>}>} fundHoldingsList
 * @returns {Array<{code:string, name:string, totalPct:number, fundCount:number, avgPct:number, funds:string[]}>}
 *         按总权重降序排列
 *
 * @example
 * const result = aggregateStockWeights([
 *   { fundCode: '110011', holdings: [{ code: '600519', name: '贵州茅台', pct: 9.92 }] },
 *   { fundCode: '110022', holdings: [{ code: '600519', name: '贵州茅台', pct: 8.45 }] },
 * ]);
 * // [{ code: '600519', name: '贵州茅台', totalPct: 18.37, fundCount: 2, avgPct: 9.19, funds: ['110011','110022'] }]
 */
export function aggregateStockWeights(fundHoldingsList) {
  const agg = new Map();

  for (const { fundCode, holdings } of fundHoldingsList) {
    for (const { code, name, pct } of holdings) {
      if (!agg.has(code)) {
        agg.set(code, { code, name, totalPct: 0, fundCount: 0, funds: [] });
      }
      const entry = agg.get(code);
      entry.totalPct += pct;
      entry.fundCount++;
      entry.funds.push(fundCode);
    }
  }

  return [...agg.values()]
    .map(entry => ({
      ...entry,
      totalPct: Math.round(entry.totalPct * 100) / 100,
      avgPct: Math.round((entry.totalPct / entry.fundCount) * 100) / 100,
    }))
    .sort((a, b) => b.totalPct - a.totalPct);
}

/**
 * 将股票代码转为新浪行情 API 的交易所前缀格式。
 *
 * 规则：
 *   已带前缀（hk/rt_hk/sh/sz/bj） → 原样返回
 *   5 位数字 → hk（港股）
 *   8/4/920 开头 → bj（北交所）
 *   5/6/9 开头   → sh（上海，含科创板 688）
 *   0/3 开头     → sz（深圳，含创业板 300）
 *
 * @param {string} code 股票代码（纯数字或已带前缀）
 * @returns {string} 带前缀的完整代码，如 "sh600519"
 *
 * @example
 * toSinaSymbol('600519')  // 'sh600519'
 * toSinaSymbol('000858')  // 'sz000858'
 * toSinaSymbol('920037')  // 'bj920037'
 * toSinaSymbol('01801')   // 'hk01801'
 * toSinaSymbol('hk00700') // 'hk00700'
 */
export function toSinaSymbol(code) {
  if (/^(hk|rt_hk|us|bj|sh|sz)/i.test(code)) return code;
  if (/^\d{5}$/.test(code)) return `hk${code}`;
  if (/^(8|4|920)/.test(code)) return `bj${code}`;
  if (/^[569]/.test(code)) return `sh${code}`;
  return `sz${code}`;
}

export default StockMarket;
