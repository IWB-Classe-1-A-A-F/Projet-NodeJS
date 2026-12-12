// Point d'entrée public du framework : l'application n'importe que d'ici.
export { HttpError, isHttpError } from "./errors.ts";
export type { ErrorBody } from "./errors.ts";
export { QueryBuilderError, quoteIdentifier } from "./database/identifiers.ts";
export {
  type Comparison,
  type CompiledQuery,
  type Operator,
  type TextSearchLanguage,
} from "./database/sql-parts.ts";
export { SelectQuery, from, type AggregateFunction, type Direction } from "./database/select-query.ts";
export {
  DeleteQuery,
  InsertQuery,
  UpdateQuery,
  deleteFrom,
  insertInto,
  update,
} from "./database/write-queries.ts";
export { DatabaseError, PG_ERROR, readRow, type RowReader } from "./database/rows.ts";
export {
  createDatabase,
  openDatabase,
  type Buildable,
  type Database,
  type Executor,
  type PoolClientLike,
  type PoolLike,
  type RowMapper,
} from "./database/database.ts";
export { loadMigrations, type Migration } from "./database/migrations.ts";

export type {
  AppConfig,
  AuthenticatedUser,
  Context,
  FieldError,
  Handler,
  Middleware,
  ParseResult,
  Reply,
  RouteInfo,
  Schema,
} from "./contracts.ts";
export {
  compilePattern,
  RoutePatternError,
  type CompiledPattern,
  type RouteParams,
  type UrlParams,
} from "./routing/pattern.ts";
export {
  appRouter,
  Route,
  RouteDefinition,
  RouteRegistrar,
  RouteRegistrationError,
  Router,
  UrlGenerationError,
  type GroupOptions,
  type Resolution,
  type RouterOptions,
} from "./routing/router.ts";
export { compose } from "./pipeline/compose.ts";
export {
  createDispatcher,
  type Dispatcher,
  type DispatcherOptions,
  type RequestBase,
} from "./pipeline/dispatch.ts";
export { errorReply, INTERNAL_ERROR_MESSAGE, toErrorReply } from "./pipeline/error-handler.ts";
export { escapeHtml } from "./response/escape.ts";
export {
  builtinSerializers,
  createSerialize,
  htmlSerializer,
  jsonSerializer,
  RAW_FORMAT,
  textSerializer,
  xmlSerializer,
  type Serialized,
  type SerializedBody,
  type Serializer,
  type SerializerMap,
} from "./response/serializers.ts";
export {
  configFromEnv,
  ConfigError,
  DEFAULT_SECURITY_HEADERS,
  ENV_NAMES,
  validateConfig,
  type Environment,
} from "./config/config.ts";
export {
  bodyLimitFor,
  MULTIPART_OVERHEAD_BYTES,
  readBody,
  toRequestBase,
  type BodyResult,
  type BodySource,
  type IncomingLike,
} from "./http/request.ts";
export { writeReply, type ReplyTarget } from "./http/respond.ts";
export {
  v,
  validate,
  validated,
  type Infer,
  type ObjectOutput,
  type OptionalValidator,
  type Validator,
} from "./validation/validator.ts";
export { authenticate, requireAuth, requireRole } from "./security/auth.ts";
export { passwordHasher, type PasswordHasher } from "./security/password.ts";
export { signToken, verifyToken, type TokenCheck, type TokenOptions } from "./security/token.ts";
export { parseMultipart, type MultipartForm, type UploadedFile } from "./upload/multipart.ts";
export {
  createStorage,
  resolveInside,
  type Storage,
  type StorageOptions,
  type StoredFile,
} from "./upload/storage.ts";
export { compression, negotiateEncoding, type Encoding } from "./middlewares/compression.ts";
export { requestLogger, type LogWriter } from "./middlewares/logger.ts";
export { rateLimit, type RateLimitOptions } from "./middlewares/rate-limit.ts";
export { cors } from "./middlewares/cors.ts";
export { securityHeaders } from "./middlewares/security-headers.ts";
export { createMetrics, type Metrics, type MetricsSnapshot } from "./middlewares/metrics.ts";
export {
  createKernel,
  Kernel,
  KernelError,
  listenAddress,
  stopOnSignals,
  type KernelOptions,
  type KernelStatus,
  type ListenAddress,
  type RoutesContext,
  type ShutdownOptions,
  type SignalSource,
} from "./kernel.ts";

export { createPauseSwitch, type PauseSwitch } from "./cli/pause.ts";
export {
  runConsole,
  ServerConsole,
  type ConsoleOptions,
  type ConsoleState,
  type ListenTarget,
  type RunConsoleOptions,
  type ServerControl,
} from "./cli/console.ts";