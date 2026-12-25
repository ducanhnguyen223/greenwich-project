import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateAgreementInput as validate } from '../src/agreement-input.ts';

const sample = JSON.parse(readFileSync(new URL('../examples/agreement.valid.json', import.meta.url)));
function rejects(change, code, path) {
  const input = structuredClone(sample);
  change(input);
  const result = validate(input);
  assert.equal(result.success,false);
  assert.equal('data' in result,false);
  assert.ok(result.errors.some(e=>e.code === code && e.path.join('.') === path),JSON.stringify(result));
}

test('both companies need distinct identifiers; reject invisible, unknown and missing facts', () => {
  rejects(f=>{f.customer.identifier=' de\u200bmo-a ';},'same_party','customer.identifier');
  rejects(f=>{f.provider.representative='\u200b';},'invalid_value','provider.representative');
  rejects(f=>{delete f.customer.authority;},'required','customer.authority');
  rejects(f=>{f.scope='  ';},'required','scope');
  rejects(f=>{f.deliverables='invalid\u0000';},'invalid_value','deliverables');
  rejects(f=>{f.customer.extra='x';},'unknown_field','customer');
  for (const value of [null, [], true, 1, 'agreement']) assert.equal(validate(value).success,false);
});

test('never infer a fee, currency, tax treatment or tax rate', () => {
  rejects(f=>{delete f.fee;},'required','fee');
  for (const key of ['currency','amount','vat_treatment'])
    rejects(f=>{delete f.fee[key];},'required','fee.'+key);
  rejects(f=>{f.fee.currency='USD';},'invalid_value','fee.currency');
  rejects(f=>{f.fee.vat_treatment='10%';},'invalid_value','fee.vat_treatment');
  rejects(f=>{f.fee.vat_rate=10;},'unknown_field','fee');
  for (const treatment of ['included','excluded','not_applicable']) {
    const input = structuredClone(sample);
    input.fee.vat_treatment = treatment;
    const before = structuredClone(input);
    assert.deepEqual(validate(input),{success:true,data:before});
    assert.deepEqual(input,before);
  }
});

test('only positive whole VND amounts within the demo limit; no rounding or string coercion', () => {
  for (const n of [0,-1,0.5,'30000000',null,NaN,Infinity,1e12+1]) {
    rejects(f=>{f.fee.amount=n;},'invalid_value','fee.amount');
    rejects(f=>{f.payment_schedule[0].amount=n;},'invalid_value','payment_schedule.0.amount');
  }
  for (const delta of [-1,1])
    rejects(f=>{f.payment_schedule[1].amount+=delta;},'payment_total','payment_schedule');
});

test('calendar and term boundaries are checked before comparing deadlines', () => {
  rejects(f=>{f.effective_date='2027-02-29';},'invalid_value','effective_date');
  rejects(f=>{f.end_date='2027-01-01';},'date_order','end_date');
  rejects(f=>{f.payment_schedule[0].due_date='2027-02-30';},'invalid_value','payment_schedule.0.due_date');
  for (const day of ['2027-01-31','2027-04-01'])
    rejects(f=>{f.milestones[0].due_date=day;},'milestone_outside_term','milestones.0.due_date');
  const f = structuredClone(sample);
  f.effective_date = f.end_date = '2028-02-29';
  for (const row of [...f.milestones,...f.payment_schedule]) row.due_date=f.effective_date;
  assert.equal(validate(f).success,true);
});

test('a payment may be an advance, but cannot precede an explicitly linked milestone', () => {
  rejects(f=>{f.payment_schedule[0].due_date='2027-01-31';},'payment_before_effective','payment_schedule.0.due_date');
  rejects(f=>{f.payment_schedule[1].after_milestone='M3';},'unknown_milestone','payment_schedule.1.after_milestone');
  rejects(f=>{f.payment_schedule[1].due_date='2027-03-24';},'payment_before_milestone','payment_schedule.1.due_date');
  rejects(f=>{f.milestones[1].id='m\u200b1';},'duplicate_milestone','milestones.1.id');
  const f = structuredClone(sample);
  f.milestones.reverse();
  f.payment_schedule[1].after_milestone='m2';
  f.payment_schedule[1].due_date='2027-04-01';
  assert.deepEqual(validate(f),{success:true,data:f});
});

test('bounded schedules must have at least one row', () => {
  for (const field of ['milestones','payment_schedule']) {
    for (const count of [0,31]) rejects(f=>{f[field]=Array(count).fill(f[field][0]);},'invalid_value',field);
  }
});

test('clarify an invalid term before questioning dependent dates', () => {
  const result = validate({...sample,effective_date:'2027-04-01'});
  assert.deepEqual(result.errors.map(e=>e.code),['date_order']);
});

test('ask only for the missing party fact without echoing submitted values', () => {
  const f = structuredClone(sample);
  delete f.customer.authority;
  f.customer.legal_name = 'PRIVATE-FIXTURE';
  const result = validate(f);
  assert.equal(result.errors.length,1);
  assert.match(result.errors[0].message,/bên thuê.*đại diện/);
  assert.ok(!JSON.stringify(result).includes(f.customer.legal_name));
});
