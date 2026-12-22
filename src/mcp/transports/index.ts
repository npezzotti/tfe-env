import type { Logger } from "../../util/logger.js";
import { StdioTransportHandler } from "./stdio.js";
import { StreamableHttpTransportHandler } from "./streamableHttp.js";
import type { TransportHandler, TransportOptions } from "./types.js";

export * from "./types.js";

export function createTransportHandler(opts: TransportOptions, logger: Logger): TransportHandler {
  switch (opts.type) {
    case 'stdio':
      return new StdioTransportHandler();
    case 'streamable-http':
      return new StreamableHttpTransportHandler(opts, logger);
  }
}
