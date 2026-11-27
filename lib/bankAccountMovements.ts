import { BANK_ACCOUNT_TYPE, type BankAccount, type BankAccountType } from './types.ts';

/** A change to the bank balance of the account that matches a port. */
export interface BankAccountMovement {
  portType: string;
  delta: number;
}

export interface PlannedBankAccountMovement {
  accountType: BankAccountType;
  delta: number;
}

function isBankAccountType(value: string): value is BankAccountType {
  return (BANK_ACCOUNT_TYPE as readonly string[]).includes(value);
}

/** Bank-side effect of a cash transaction: depositing into a port draws from the bank. */
export function cashTransactionMovement(
  transaction: { port_type: string; type: string; amount: number },
  reverse = false,
): BankAccountMovement {
  const amount = Number(transaction.amount);
  const delta = transaction.type === 'deposit' ? -amount : amount;
  return { portType: transaction.port_type, delta: reverse ? -delta : delta };
}

/**
 * Nets the movements per account and checks them against the current balances, so a
 * missing account or an insufficient balance is reported before anything is saved.
 * Ports without a bank account type (custom stock ports) have no account to move.
 */
export function planBankAccountMovements(
  accounts: Pick<BankAccount, 'account_type' | 'balance'>[],
  movements: BankAccountMovement[],
): PlannedBankAccountMovement[] {
  const totals = new Map<BankAccountType, number>();
  for (const { portType, delta } of movements) {
    if (!isBankAccountType(portType) || !Number.isFinite(delta)) continue;
    totals.set(portType, (totals.get(portType) ?? 0) + delta);
  }

  const planned: PlannedBankAccountMovement[] = [];
  for (const [accountType, delta] of totals) {
    // Reverting and re-applying the same amount nets to zero (or float noise).
    if (Math.abs(delta) < 1e-9) continue;
    const account = accounts.find((item) => item.account_type === accountType);
    if (!account) throw new Error(`ยังไม่มีบัญชีเงินฝากประเภท ${accountType} สำหรับรับรายการนี้`);
    if (Number(account.balance) + delta < 0) {
      throw new Error(`ยอดบัญชี ${accountType} ไม่พอสำหรับรายการนี้`);
    }
    planned.push({ accountType, delta });
  }
  return planned;
}

export function hasBankAccountMovement(movements: BankAccountMovement[]): boolean {
  return movements.some(({ portType }) => isBankAccountType(portType));
}
