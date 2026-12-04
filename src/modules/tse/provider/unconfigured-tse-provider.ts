import { TseProvider } from './tse-provider';
import { TseProviderUnavailableError } from './tse-provider.errors';

const fail = (operation: string): Promise<never> =>
  Promise.reject(
    new TseProviderUnavailableError({
      operation,
      status: null,
      errorCode: 'E_NOT_CONFIGURED',
      message: 'no TSE provider plugin configured (TSE_PLUGIN_URL)',
      requestId: '-',
    }),
  );

/** Keine Cloud-TSE eingerichtet: jeder Aufruf scheitert mit `E_NOT_CONFIGURED`. */
export class UnconfiguredTseProvider extends TseProvider {
  readonly name = 'none';
  readonly configured = false;
  health(): Promise<never> {
    return fail('health');
  }
  createTse(): Promise<never> {
    return fail('createTse');
  }
  creationStatus(): Promise<never> {
    return fail('creationStatus');
  }
  info(): Promise<never> {
    return fail('info');
  }
  disable(): Promise<never> {
    return fail('disable');
  }
  registerClient(): Promise<never> {
    return fail('registerClient');
  }
  deregisterClient(): Promise<never> {
    return fail('deregisterClient');
  }
  listClients(): Promise<never> {
    return fail('listClients');
  }
  startTransaction(): Promise<never> {
    return fail('startTransaction');
  }
  updateTransaction(): Promise<never> {
    return fail('updateTransaction');
  }
  finishTransaction(): Promise<never> {
    return fail('finishTransaction');
  }
  getLastTransactionResponse(): Promise<never> {
    return fail('getLastTransactionResponse');
  }
  listStartedTransactions(): Promise<never> {
    return fail('listStartedTransactions');
  }
  listExports(): Promise<never> {
    return fail('listExports');
  }
  startExport(): Promise<never> {
    return fail('startExport');
  }
  exportStatus(): Promise<never> {
    return fail('exportStatus');
  }
  downloadExport(): Promise<never> {
    return fail('downloadExport');
  }
  deleteExport(): Promise<never> {
    return fail('deleteExport');
  }
  usageReport(): Promise<never> {
    return fail('usageReport');
  }
  creditInfo(): Promise<never> {
    return fail('creditInfo');
  }
}
