const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { createLoader } = require('./lib/load-source.cjs');
const { preOrderSkipReason } = createLoader()('src/lib/order-skip.ts');
const open = { allowed: true, reason: 'VTS_MOCK_ONLY' };
let n = 0; const check = (got, want) => { assert.equal(got, want); n++; };
// Market closed: skip quietly instead of a BLOCKED "failure".
check(preOrderSkipReason({ side: 'BUY', gate: { allowed: false, reason: 'US_MARKET_CLOSED' }, sellableQuantity: 0 }), 'US_MARKET_CLOSED');
check(preOrderSkipReason({ side: 'BUY', gate: { allowed: false, reason: 'DOMESTIC_MARKET_CLOSED' }, sellableQuantity: 0 }), 'DOMESTIC_MARKET_CLOSED');
check(preOrderSkipReason({ side: 'SELL', gate: { allowed: false, reason: 'US_MARKET_CLOSED' }, sellableQuantity: 5 }), 'US_MARKET_CLOSED');
// Trend SELL with no agent-owned shares: nothing to sell.
check(preOrderSkipReason({ side: 'SELL', gate: open, sellableQuantity: 0 }), 'NO_CONFIRMED_AGENT_SHARES');
check(preOrderSkipReason({ side: 'SELL', gate: open, sellableQuantity: NaN }), 'NO_CONFIRMED_AGENT_SHARES');
// Real orders still go through the full order path.
check(preOrderSkipReason({ side: 'SELL', gate: open, sellableQuantity: 3 }), null);
check(preOrderSkipReason({ side: 'BUY', gate: open, sellableQuantity: 0 }), null);
// Safety-lock style gate failures are NOT silently skipped; they stay visible as BLOCKED.
check(preOrderSkipReason({ side: 'BUY', gate: { allowed: false, reason: 'SAFE_LOCKED' }, sellableQuantity: 0 }), null);
check(preOrderSkipReason({ side: 'BUY', gate: { allowed: false, reason: 'AUTO_OVERSEAS_ORDER_DISABLED' }, sellableQuantity: 0 }), null);
// agent.ts must consult the skip before calling executeVtsMockOrder.
const agent = fs.readFileSync(path.resolve(__dirname, '../src/lib/agent.ts'), 'utf8');
const skipAt = agent.indexOf('preOrderSkipReason({'), execAt = agent.indexOf('await executeVtsMockOrder(');
assert.ok(skipAt > 0 && execAt > skipAt); n++;
console.log(`PASS order-skip: ${n} checks (market closed / no shares skipped, real orders and safety blocks unchanged)`);
