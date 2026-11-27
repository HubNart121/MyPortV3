import assert from 'node:assert/strict';
import test from 'node:test';
import { cashTransactionMovement, planBankAccountMovements } from '../lib/bankAccountMovements.ts';

const accounts = [
  { account_type: 'Private', balance: 500 },
  { account_type: 'Business', balance: 0 },
];

test('a missing account or short balance is rejected before anything is saved', () => {
  assert.throws(
    () => planBankAccountMovements([{ account_type: 'Private', balance: 500 }], [{ portType: 'Business', delta: 100 }]),
    /ยังไม่มีบัญชีเงินฝากประเภท Business/,
  );
  assert.throws(
    () => planBankAccountMovements(accounts, [{ portType: 'Private', delta: -600 }]),
    /ยอดบัญชี Private ไม่พอ/,
  );
});

test('custom stock ports have no bank account and are skipped', () => {
  assert.deepEqual(planBankAccountMovements([], [{ portType: 'Retirement', delta: 900 }]), []);
});

test('an edit is judged by its net effect, not by the reversal alone', () => {
  // Withdrawal 1,000 raised Private to 500 after spending; editing it to 1,200 nets +200.
  const previous = { port_type: 'Private', type: 'withdrawal', amount: 1_000 };
  const edited = { port_type: 'Private', type: 'withdrawal', amount: 1_200 };
  assert.deepEqual(
    planBankAccountMovements(accounts, [cashTransactionMovement(previous, true), cashTransactionMovement(edited)]),
    [{ accountType: 'Private', delta: 200 }],
  );
});

test('reverting and re-applying the same amount moves nothing', () => {
  const dividend = 0.1 + 0.2;
  assert.deepEqual(
    planBankAccountMovements([], [{ portType: 'Private', delta: -dividend }, { portType: 'Private', delta: dividend }]),
    [],
  );
});

test('a batch is netted into one movement per account', () => {
  const rows = [
    { port_type: 'Private', type: 'deposit', amount: 300 },
    { port_type: 'Private', type: 'withdrawal', amount: 50 },
    { port_type: 'Business', type: 'withdrawal', amount: 20 },
  ];
  assert.deepEqual(
    planBankAccountMovements(accounts, rows.map((row) => cashTransactionMovement(row))),
    [{ accountType: 'Private', delta: -250 }, { accountType: 'Business', delta: 20 }],
  );
});
