// Point d'entrée public du framework : l'application n'importe que d'ici.
export { HttpError, isHttpError } from "./errors.ts";
export type { ErrorBody } from "./errors.ts";
export { QueryBuilderError, quoteIdentifier } from "./database/identifiers.ts";
export { type Comparison, type CompiledQuery, type Operator } from "./database/sql-parts.ts";
export { SelectQuery, from, type AggregateFunction, type Direction } from "./database/select-query.ts";
export { DeleteQuery,InsertQuery,UpdateQuery,deleteFrom,insertInto,update,} from "./database/write-queries.ts";
export { DatabaseError, PG_ERROR, readRow, type RowReader } from "./database/rows.ts";
export { createDatabase, openDatabase, type Buildable, type Database, type Executor, type PoolClientLike, type PoolLike, type RowMapper, } from "./database/database.ts";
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