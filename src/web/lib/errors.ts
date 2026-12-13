/** Turning thrown values into translated, user-facing messages. */
import type { AnyErrorCode } from "../../shared/api";
import { MAX_FILE_BYTES } from "../../shared/constants";
import { tError } from "../i18n";
import { ApiClientError } from "./api-client";
import { formatBytes } from "./format";

export function errorCodeOf(e: unknown): AnyErrorCode {
  return e instanceof ApiClientError ? e.code : "UNKNOWN";
}

/** Translated message for an error code (fills in the placeholders some messages need). */
export function errorText(code: AnyErrorCode): string {
  return tError(code, { max: formatBytes(MAX_FILE_BYTES) });
}
