import test from 'node:test';
import assert from 'node:assert/strict';
import { cents, currency, performance, summarize } from './public/metrics.js';

test('MRR soma centavos exatos e exclui cancelamentos a partir da data registrada', () => {
  const data = {
    calendar: [], production: [], performance: [], goals: [], leads: [
      { A: '2026-10-01', M: '2026-10-18', O: '49,90', P: '2026-12-01' },
      { A: '2026-11-01', M: '2026-11-02', O: '19.99' },
      { A: '2026-11-04', M: '2026-12-11', O: '29,00' },
    ],
  };
  assert.equal(summarize(data, '2026-11-01', '2026-11-30', '2026-11').metrics[12], 6989n);
  assert.equal(summarize(data, '2026-12-01', '2026-12-31', '2026-12').metrics[12], 4899n);
  assert.equal(currency(cents('999999999999,99')), 'R$ 999.999.999.999,99');
});

test('profundidade das métricas respeita a plataforma e dados ausentes', () => {
  const row = { E: '200', F: '100', G: '20', M: '10' };
  assert.equal(performance([row], 'Instagram').engagement, 0.2);
  assert.equal(performance([row], 'YouTube').engagement, 0.1);
  assert.equal(performance([row], 'YouTube').clickLead, null);
  assert.equal(performance([], 'TikTok').views, null);
});
