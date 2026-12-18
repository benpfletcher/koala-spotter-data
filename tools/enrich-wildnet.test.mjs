import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyWildnet, compactWildnetDetail, enrichWildnet } from './enrich-wildnet.mjs';

const base = { sighting_id: 42, taxon_id: 860, sighting_date: '2026-12-12', project_name: 'Test project' };
const row = () => ['id', 153, -28, null, 'Record', 'WildNet', 1, null, null, { occurrenceId: 'id' }];

test('compact details preserve observations and confidentiality checks', () => {
  const sample = { ...base, identification_method: 'seen', survey_method: 'transect', sex: 'female', age: 'adult',
    vetting_stage: 'verified', locality: 'Test locality', sighting_notes: 'Synthetic field note', unused: 'x'.repeat(4096) };
  const fixtures = [sample, { ...sample, taxon_id: 42 }, { ...sample, sighting_id: 43 },
    { ...sample, occurrenceRemarks: 'Roadkill' }, { ...sample, identification_method: null, samplingProtocol: 'heard' },
    { ...sample, identification_method: null, datasetName: 'Moggill Koala Hospital Database', project_name: null },
    ...['restricted_record','taxon_confidentiality','sighting_confidentiality','source_release_restriction','project_release_restriction'].map(k=>({ ...sample, [k]: true }))];
  for (const detail of fixtures) {
    const before = row(), after = row();
    assert.equal(applyWildnet(before, base, detail), applyWildnet(after, base, compactWildnetDetail(detail)));
    assert.deepEqual(after, before);
    assert.ok(!Object.hasOwn(compactWildnetDetail(detail), 'unused'));
  }
  assert.ok(!Object.hasOwn(compactWildnetDetail({ ...sample, restricted_record: true }), 'sighting_notes'));
});

test('enrichment rewrites a legacy cache without losing source data', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wildnet-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cache = path.join(dir, 'cache.json');
  const fetched = new Date().toISOString(), detail = { ...base, identification_method: 'heard', unused: 'x'.repeat(4096) };
  await writeFile(cache, JSON.stringify({version: 1, fetched, crosswalk: { id: 42 }, records: { 42: base }, details: { 42: { fetched, record: detail } } }));
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Fixture must not touch the network'); });
  const before = row(), after = row();
  applyWildnet(before, base, detail);
  const summary = await enrichWildnet([after], cache, () => {});
  assert.deepEqual(after, before);
  assert.equal(summary.detailsCached, 1);
  assert.equal(fetch.mock.callCount(), 0);
  const kept = JSON.parse(await readFile(cache, 'utf8'));
  assert.equal(kept.details[42].fetched, fetched);
  assert.deepEqual(kept.details[42].record, compactWildnetDetail(detail));
  assert.deepEqual(kept.crosswalk, { id: 42 });
});
