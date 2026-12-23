import "server-only";

/** A failure talking to the broker (OANDA, the MT5 bridge). `status` is the HTTP status to report. */
export class BrokerError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "BrokerError";
    this.status = status;
  }
}
