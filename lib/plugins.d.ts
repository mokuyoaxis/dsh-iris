/** Experimental v0. Trusted local code; no sandbox, discovery, installation or implicit grant. */
import type { ProviderCapability, ProviderMethod, ProviderOperations, ProviderConnection, ProviderFactoryContext, ProviderErrorRecord } from './provider-context.js';
export { PROVIDER_FACTORY_CONTEXT_VERSION } from './provider-context.js';
export type { ProviderCapability, ProviderMethod, ProviderOperations, ProviderConnection, ProviderFactoryContext, ProviderNetwork,
  ProviderErrorRecord, ProviderStage, ProviderAcceptance, ProviderErrorCategory, ProviderOperationContext, ProviderSubmitRequest,
  ProviderSubmissionResult, ProviderRemoteRequest, ProviderPollResult, ProviderCancelResult, ProviderDownloadRequest,
  ProviderDiscoveryRequest, ProviderDiscoveryResult, ProviderArtifact, ProviderImageInput, ProviderMediaInput } from './provider-context.js';
export class ProviderContractError extends Error {
  constructor(message: string, details?: Partial<ProviderErrorRecord>);
  readonly stage: ProviderErrorRecord['stage'];
  readonly category: ProviderErrorRecord['category'];
  readonly acceptance: ProviderErrorRecord['acceptance'];
  readonly retryable: boolean;
  readonly safeMessage: string;
  readonly httpStatus?: number;
  readonly providerCode?: string;
  /** Optional transient transport hint, read by Core health before error persistence. */
  retryAfterMs?: number;
  toJSON(): ProviderErrorRecord;
}
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type PluginKind = 'providers' | 'operations' | 'pages' | 'renderers' | 'settings';
export type PluginMediaKind = 'image' | 'audio' | 'video' | 'text' | 'json';
export const PLUGIN_CONTRACT_VERSION: 0;
export const PLUGIN_KINDS: readonly PluginKind[];
export const PLUGIN_MEDIA_KINDS: readonly PluginMediaKind[];
export type PluginCoreCommand = 'artifact.inspect' | 'artifact.read' | 'artifact.list' | 'artifact.lineage' | 'task.inspect' | 'task.list' | 'artifact.import';
export const PLUGIN_CORE_COMMANDS: Readonly<Record<PluginCoreCommand, 'reader' | 'writer'>>;
export class PluginContractError extends Error { constructor(code: string, message: string); readonly code: string; }
export interface PluginDependency {
  readonly contractVersion: 0;
  readonly pluginId: string;
  readonly pluginVersion: string;
  readonly kind: PluginKind;
  /** Fully qualified pluginId.localId. */
  readonly contributionId: string;
  readonly contributionVersion: string;
}
export interface Contribution { readonly id: string; readonly version: string; readonly title: string; }
export interface ProviderContribution extends Contribution {
  readonly capabilities: readonly ('image-gen' | 'video-gen' | 'tts' | 'music-gen' | 'transcribe')[];
  readonly configuration?: readonly { key: 'baseUrl' | 'mediaBaseUrl' | 'apiKey'; label: string; type: 'url' | 'secret'; required?: boolean; advanced?: boolean }[];
}
export interface OperationUiHint {
  readonly category?: 'local-tool' | 'transform';
  readonly summary?: string;
}
export interface OperationContribution extends Contribution {
  readonly mode: 'reader' | 'writer';
  readonly commands: readonly PluginCoreCommand[];
  /** Top-level string or string-array input fields containing source Artifact IDs. Bound at acceptance. */
  readonly artifactInputs?: readonly string[];
  /** Optional explicit per-field multimodal media kinds. Omitted fields default to legacy 8 MiB static images. */
  readonly artifactInputTypes?: Readonly<Record<string, readonly PluginMediaKind[]>>;
  /** Optional explicit multimodal output kinds allowed via artifact.import({ media_type, bytes }). */
  readonly artifactOutputKinds?: readonly PluginMediaKind[];
  /** Optional declarative hint for host-owned workbench Schema forms. */
  readonly ui?: OperationUiHint;
  /** Closed root object; supported JSON Schema subset documented in PLUGINS.md. */
  readonly inputSchema: { readonly type: 'object'; readonly additionalProperties: false; readonly [key: string]: JsonValue };
}
export interface PageContribution extends Contribution {
  /** Plugin-relative bundled JS/MJS module. Explicit entry loader pins it before Panel selection. */
  readonly entry: string;
  readonly styles?: readonly string[];
}
export interface RendererContribution extends PageContribution { readonly mediaTypes: readonly string[]; }
export interface SettingsContribution extends PageContribution {}
export interface PluginPanelSelection {
  readonly pages?: readonly string[];
  readonly settings?: readonly string[];
  readonly renderers?: readonly string[];
}
export interface PluginManifest {
  readonly contractVersion: 0;
  readonly id: string;
  readonly version: string;
  /** SemVer precedence interval, min inclusive/maxExclusive exclusive. Not npm range syntax. */
  readonly compatibility: { readonly min: string; readonly maxExclusive: string };
  readonly contributions: {
    readonly providers?: readonly ProviderContribution[];
    readonly operations?: readonly OperationContribution[];
    readonly pages?: readonly PageContribution[];
    readonly renderers?: readonly RendererContribution[];
    readonly settings?: readonly SettingsContribution[];
  };
}
export interface PluginCoreArtifactRecord {
  readonly schemaVersion: 0;
  readonly id: string;
  readonly kind: string;
  readonly mediaType: string;
  readonly size: number;
  readonly createdAt: string;
  readonly digest: { readonly algorithm: 'sha256'; readonly value: string };
  readonly relations: readonly { readonly type: string; readonly artifactId: string }[];
  readonly metadata: Readonly<Record<string, JsonValue>>;
}
export interface PluginCoreArtifactSummary {
  readonly artifactId: string;
  readonly kind: string;
  readonly mediaType: string;
  readonly size: number;
  readonly createdAt: string;
  readonly width?: number;
  readonly height?: number;
}
export interface PluginCoreArtifactLineageItem extends PluginCoreArtifactSummary {
  readonly relation: string;
}
export interface PluginCoreArtifactInspectResult {
  readonly contractVersion: 0;
  readonly command: 'artifact.inspect';
  readonly artifact: PluginCoreArtifactRecord;
}
export interface PluginCoreArtifactListResult {
  readonly contractVersion: 0;
  readonly command: 'artifact.list';
  readonly schemaVersion: 0;
  readonly revision: number;
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly artifacts: readonly PluginCoreArtifactRecord[];
}
export interface PluginCoreArtifactReadResult {
  readonly contractVersion: 0;
  readonly artifact: PluginCoreArtifactRecord;
  /** Present when the operation declares explicit artifactInputTypes. */
  readonly mediaType?: string;
  /** Base64-encoded artifact bytes; present when the operation declares explicit artifactInputTypes. */
  readonly bytesBase64?: string;
  /** Legacy Base64 field retained for image artifacts. */
  readonly imageBase64?: string;
}
export interface PluginCoreArtifactLineageResult {
  readonly contractVersion: 0;
  readonly artifact: PluginCoreArtifactSummary;
  readonly parents: readonly PluginCoreArtifactLineageItem[];
  readonly totalParents: number;
  readonly missingParents: number;
  readonly children: readonly PluginCoreArtifactLineageItem[];
  readonly totalChildren: number;
  readonly runs: readonly JsonValue[];
  readonly totalRuns: number;
}
export interface PluginCoreArtifactImportResult {
  readonly contractVersion: 0;
  readonly artifact: PluginCoreArtifactRecord;
}
export interface PluginCoreTaskRecord {
  readonly schemaVersion: 0;
  readonly semanticsVersion: 2 | 3;
  readonly id: string;
  readonly capability: 'image' | 'video' | 'tts' | 'music' | 'transcribe' | 'vision';
  readonly status: string;
  readonly phase?: string;
  readonly acceptance?: string;
  readonly outcome?: string;
  readonly deliveryState?: string;
  readonly providerId?: string;
  readonly modelRef?: string;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly artifactIds: readonly string[];
  readonly [key: string]: JsonValue | undefined;
}
export interface PluginCoreTaskInspectResult {
  readonly contractVersion: 0;
  readonly command: 'task.inspect';
  readonly task: PluginCoreTaskRecord;
}
export interface PluginCoreTaskListResult {
  readonly contractVersion: 0;
  readonly command: 'task.list';
  readonly schemaVersion: 0;
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly dropped: number;
  readonly tasks: readonly PluginCoreTaskRecord[];
}
export interface PluginCoreCommandInputMap {
  readonly 'artifact.inspect': { readonly artifact_id: string };
  readonly 'artifact.read': { readonly artifact_id: string };
  readonly 'artifact.list': { readonly offset?: number; readonly limit?: number; readonly kind?: string; readonly media_type?: string; readonly task_id?: string };
  readonly 'artifact.lineage': { readonly artifact_id: string };
  readonly 'task.inspect': { readonly task_id: string };
  readonly 'task.list': { readonly offset?: number; readonly limit?: number; readonly status?: string; readonly capability?: string; readonly provider_id?: string; readonly model_ref?: string; readonly outcome?: string; readonly delivery_state?: string };
  readonly 'artifact.import': { readonly image_bytes: Uint8Array } | { readonly media_type: string; readonly bytes: Uint8Array };
}
export interface PluginCoreCommandResultMap {
  readonly 'artifact.inspect': PluginCoreArtifactInspectResult;
  readonly 'artifact.read': PluginCoreArtifactReadResult;
  readonly 'artifact.list': PluginCoreArtifactListResult;
  readonly 'artifact.lineage': PluginCoreArtifactLineageResult;
  readonly 'task.inspect': PluginCoreTaskInspectResult;
  readonly 'task.list': PluginCoreTaskListResult;
  readonly 'artifact.import': PluginCoreArtifactImportResult;
}
export interface PluginOperationContext {
  readonly signal: AbortSignal;
  readonly dependency: PluginDependency;
  readonly core: {
    execute<K extends PluginCoreCommand>(command: K, input: PluginCoreCommandInputMap[K]): Promise<PluginCoreCommandResultMap[K]>;
  };
}
export type PluginOperation = (input: Readonly<Record<string, JsonValue>>, context: PluginOperationContext) => JsonValue | Promise<JsonValue>;
export interface ProviderAdapterInput {
  id: string; protocol: string; capabilities: ProviderCapability[]; contractVersion?: 0;
  operations: ProviderOperations;
  unsupported?: Partial<Record<ProviderMethod, string>>;
  prepareInput?: (...args: any[]) => unknown;
  unsupportedPreparation?: string;
  pluginDependency?: PluginDependency;
}
export type ProviderAdapter = Readonly<Omit<ProviderAdapterInput, 'contractVersion' | 'capabilities' | 'operations' | 'unsupported'> & {
  contractVersion: 0;
  capabilities: readonly ProviderCapability[];
  operations: Readonly<ProviderOperations>;
  unsupported: Readonly<Partial<Record<ProviderMethod, { readonly reason: string }>>>;
}>;
export function defineProviderAdapter(input: ProviderAdapterInput): ProviderAdapter;
export function normalizeMediaEndpoint(value: string): string;
export type VideoMode = 't2v' | 'i2v' | 's2v';
export interface ScalarParameterDescriptor {
  readonly id: string;
  readonly label?: string;
  readonly type: 'string' | 'number' | 'integer' | 'boolean';
  readonly default?: string | number | boolean;
  readonly min?: number;
  readonly max?: number;
  readonly choices?: readonly (string | number)[];
}
export interface ProviderImplementation {
  normalizeEndpoint(value: string): string;
  createAdapter(provider: Readonly<ProviderConnection>, context: Readonly<ProviderFactoryContext>): ProviderAdapter;
  supportsModel?(input: { provider: Record<string, unknown>; modelId: string; capability: string; checkEndpoint?: boolean }): boolean;
  supportsImageEdit?(modelId: string): boolean;
  supportsVideoMode?(modelId: string, mode: VideoMode): boolean;
  modelParameters?(input: { provider: Record<string, unknown>; modelId: string; capability: string }): readonly ScalarParameterDescriptor[];
}
export interface PluginActivationContext {
  readonly coreVersion: string;
  readonly plugin: { readonly id: string; readonly version: string };
  /** Register during activate, including before awaited initialization; reverse order cleanup. */
  onDispose(cleanup: () => void | Promise<void>): void;
}
export interface PluginImplementation {
  readonly providers?: Readonly<Record<string, ProviderImplementation>>;
  readonly operations?: Readonly<Record<string, PluginOperation>>;
}
export interface CorePlugin {
  readonly manifest: PluginManifest;
  activate(context: PluginActivationContext): PluginImplementation | Promise<PluginImplementation>;
}
export function definePlugin(definition: CorePlugin): CorePlugin;
export interface ProviderRegistry {
  descriptor(id: string): Readonly<Record<string, any>> | undefined;
  snapshot(): { state: string; protocols: Record<string, any>[]; extensions: { id: string; version: string }[]; activeCalls: number; cleanupFailed: boolean; contractVersion: 0 };
  createAdapter(id: string, provider: Record<string, any>, options?: Record<string, any>): ProviderAdapter;
  dispose(): Promise<void>;
}
export interface CorePluginRegistry {
  readonly providers: ProviderRegistry;
  snapshot(): {
    contractVersion: 0; coreVersion: string; state: string; activeCalls: number; cleanupFailed: boolean;
    plugins: PluginManifest[];
    contributions: {
      providers: (ProviderContribution & { dependency: PluginDependency })[];
      operations: (OperationContribution & { dependency: PluginDependency })[];
      pages: (PageContribution & { dependency: PluginDependency })[];
      renderers: (RendererContribution & { dependency: PluginDependency })[];
      settings: (SettingsContribution & { dependency: PluginDependency })[];
    };
  };
  dependency(kind: PluginKind, qualifiedId: string): PluginDependency;
  assertDependency(dependency: PluginDependency): PluginDependency;
  dispose(): Promise<void>;
}
export function createCorePluginRegistry(options?: { plugins?: CorePlugin[]; coreVersion?: string }): Promise<CorePluginRegistry>;
export function loadCorePluginRegistry(options?: { entries?: string[]; coreVersion?: string }): Promise<CorePluginRegistry>;
export type CoreCapabilityScope = 'read' | 'create' | 'execute' | 'stop';
export type CoreBridgeCapability = 'image-edit' | 'image-generate' | 'tts' | 'transcribe' | 'music'
  | 'video-generate' | 'video-i2v' | 'video-s2v'
  | 'vision' | 'ocr' | 'vision-locate' | 'media-summarize'
  | 'local-media' | 'inbox' | 'html-render' | 'outbox';
export interface ContributionAccess {
  readonly local: 'requires-configuration' | 'requires-grant' | 'descriptor-only' | 'unavailable';
  readonly web: 'via-media-flow' | 'via-operation' | 'not-exposed' | 'durable-operation-required' | 'not-mounted' | 'available-in-panel' | 'unavailable';
  readonly mcp: 'via-media-flow' | 'requires-selection' | 'not-exposed' | 'durable-operation-required' | 'not-applicable' | 'unavailable';
}
export interface CatalogContribution extends Contribution {
  readonly dependency: PluginDependency;
  /** Declaration/assembly facts only; never the caller's authorization or service health. */
  readonly access: ContributionAccess;
}
export interface CoreCapabilitySnapshot {
  readonly contractVersion: 0;
  readonly state: string;
  readonly coreVersion?: string;
  readonly scopeOptions: readonly { readonly id: CoreCapabilityScope; readonly title: string }[];
  readonly controlTools: readonly string[];
  readonly groups: readonly {
    readonly id: CoreBridgeCapability; readonly recipe?: string; readonly title: string; readonly label: string; readonly shortTitle: string;
    readonly media: string; readonly requiresAudio?: boolean; readonly requiresVideo?: boolean; readonly requiresVision?: boolean;
    readonly requiresInbox?: boolean; readonly requiresHtmlRender?: boolean; readonly requiresOutbox?: boolean; readonly tools: readonly string[];
  }[];
  readonly tools: readonly { readonly name: string; readonly scope: CoreCapabilityScope; readonly description: string }[];
  readonly pluginTools: CoreCapabilitySnapshot['tools'];
  readonly pluginControlTools: readonly string[];
  readonly media: readonly { readonly id: string; readonly title: string; readonly note?: string; readonly capabilities: readonly CoreBridgeCapability[] }[];
  readonly plugins: readonly { readonly id: string; readonly version: string; readonly compatibility: PluginManifest['compatibility'] }[];
  readonly contributions: {
    readonly providers: readonly (ProviderContribution & CatalogContribution)[];
    readonly operations: readonly (OperationContribution & CatalogContribution)[];
    /** No browser module path is exposed or mounted by discovery. */
    readonly pages: readonly CatalogContribution[];
    readonly renderers: readonly (CatalogContribution & { readonly mediaTypes: readonly string[] })[];
    readonly settings: readonly CatalogContribution[];
  };
}
export interface CoreCapabilityCatalog {
  snapshot(options?: {
    audioEnabled?: boolean; videoEnabled?: boolean; visionEnabled?: boolean;
    inboxEnabled?: boolean; outboxEnabled?: boolean; htmlRenderEnabled?: boolean; selectionEnabled?: boolean;
    panelContributions?: PluginPanelSelection; allowedOperations?: readonly string[];
  }): CoreCapabilitySnapshot;
  /** Validate an explicit local selection. Does not invoke, persist a grant or enable MCP/Web. */
  selectOperations(ids?: readonly string[]): readonly (OperationContribution & CatalogContribution)[];
}
export function createCoreCapabilityCatalog(options?: { registry?: CorePluginRegistry }): CoreCapabilityCatalog;
export interface CorePluginHost {
  call(id: string, input: Record<string, JsonValue>, options?: { dependency?: PluginDependency; signal?: AbortSignal }): Promise<{ dependency: PluginDependency; value: JsonValue }>;
  snapshot(): { state: string; queuedWrites: number; activeWrites: number; activeReaders: number; cleanupFailed: boolean };
  /** Caller disposes the shared registry after every host has closed. */
  dispose(): Promise<ReturnType<CorePluginHost['snapshot']>>;
}
export function createCorePluginHost(options: { dataRoot: string; registry: CorePluginRegistry; allowedOperations?: string[] }): CorePluginHost;
export interface CorePluginWorkbenchSnapshot {
  readonly contractVersion: 0;
  readonly state: string;
  readonly origin: string | null;
  /** Media writes remain disabled; optional Provider editing has a separate owner gate. */
  readonly readOnly: true;
  readonly activeReads: number;
  readonly cleanupFailed?: boolean;
}
export interface CorePluginWorkbench {
  start(options?: { port?: number }): Promise<{ readonly origin: string; readonly accessToken: string; readonly loginUrl: string; readonly loginExpiresAt: string }>;
  snapshot(): CorePluginWorkbenchSnapshot;
  readonly closed: Promise<CorePluginWorkbenchSnapshot>;
  dispose(): Promise<CorePluginWorkbenchSnapshot>;
}
export interface CorePasswordPluginWorkbench extends Omit<CorePluginWorkbench, 'start'> {
  start(options?: { port?: number }): Promise<{ readonly origin: string; readonly accessToken: string; readonly loginUrl: string;
    readonly authentication: { readonly mode: 'password'; readonly configured: boolean; readonly authId: string;
      readonly rememberDays: 30; readonly minPasswordLength: 8; readonly maxPasswordLength: 128 } }>;
}
export interface CorePluginWorkbenchOptions {
  dataRoot: string; registry?: CorePluginRegistry; panelContributions?: PluginPanelSelection;
  panelManifestPath?: string; providerConfigPath?: string; allowProviderManagement?: boolean;
  /** Omitted: no business runner. []: reconcile/read history only. IDs: explicitly enabled durable businesses. */
  allowedOperations?: string[];
  /** Explicit private directory outside dataRoot. Enables owner connection management. */
  connectionStore?: string;
  /** Enable the standard HTTP /mcp edge. Does not start a second Core. */
  allowMcp?: boolean;
  /** Optional persistent browser password/session store, in a private directory outside dataRoot. */
  workbenchAuth?: { directory: string };
}
export function createCorePluginWorkbench(options: CorePluginWorkbenchOptions & { workbenchAuth: { directory: string } }): CorePasswordPluginWorkbench;
export function createCorePluginWorkbench(options: Omit<CorePluginWorkbenchOptions, 'workbenchAuth'> & { workbenchAuth?: undefined }): CorePluginWorkbench;
export function createCorePluginWorkbench(options: CorePluginWorkbenchOptions): CorePluginWorkbench | CorePasswordPluginWorkbench;
export function checkedPluginDependency(value: unknown): PluginDependency;
export function comparePluginVersions(a: string, b: string): -1 | 0 | 1;

export interface PluginTheme { readonly mode: 'light' | 'dark'; readonly density: string; readonly accent: 'iris'; }
export interface PluginWebSession {
  readonly contractVersion: 0;
  readonly instanceId: string;
  readonly rootId?: string | null;
  readonly operations: readonly string[];
  readonly readOnly: boolean;
  readonly audio: boolean;
  readonly music: boolean;
  readonly video: boolean;
  readonly vision: boolean;
  readonly inbox: boolean;
  readonly outbox: boolean;
  readonly htmlRender: boolean;
  readonly providerManagement: boolean;
  readonly pluginExecution: boolean;
  readonly pluginOperations: readonly PluginDependency[];
}
export interface PluginArtifact { readonly id: string; readonly mediaType: string; readonly label?: string; }
export interface PluginWebRequestOptions { readonly signal?: AbortSignal; }
export interface PluginBusinessRequest {
  readonly key: string;
  readonly operationId: string;
  readonly dependency: PluginDependency;
  readonly input: Readonly<Record<string, JsonValue>>;
}
export interface PluginDurableOperation {
  readonly contractVersion: 0;
  readonly id: string;
  readonly rootId: string;
  readonly action: 'plugin.execute';
  readonly operationId: string;
  readonly dependency: PluginDependency;
  readonly input: Readonly<Record<string, JsonValue>>;
  readonly inputDigest: string;
  readonly sourceArtifactIds: readonly string[];
  readonly revision: number;
  readonly state: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled' | 'interrupted';
  readonly cancelRequested: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  readonly failureCode?: 'dependency_unavailable' | 'permission_denied' | 'execution_failed';
  readonly result?: { readonly value: JsonValue; readonly artifactIds: readonly string[] };
}
export interface PluginWebApi {
  runs(query?: Readonly<Record<string, string>>, options?: PluginWebRequestOptions): Promise<JsonValue>;
  run(id: string, options?: PluginWebRequestOptions): Promise<JsonValue>;
  models(options?: PluginWebRequestOptions): Promise<JsonValue>;
  audioModels(options?: PluginWebRequestOptions): Promise<JsonValue>;
  musicModels(options?: PluginWebRequestOptions): Promise<JsonValue>;
  videoModels(query?: Readonly<Record<string, string>>, options?: PluginWebRequestOptions): Promise<JsonValue>;
  visionModels(options?: PluginWebRequestOptions): Promise<JsonValue>;
  artifacts(query?: Readonly<Record<string, string>>, options?: PluginWebRequestOptions): Promise<JsonValue>;
  artifactMeta(id: string, options?: PluginWebRequestOptions): Promise<JsonValue>;
  artifactLineage(id: string, options?: PluginWebRequestOptions): Promise<JsonValue>;
  runLineage(id: string, options?: PluginWebRequestOptions): Promise<JsonValue>;
  artifact(artifact: PluginArtifact, options?: PluginWebRequestOptions): Promise<Blob>;
  /** Only settings mounts in an explicitly enabled owner Provider-management session. */
  readonly providers?: {
    read(options?: PluginWebRequestOptions): Promise<JsonValue>;
    save(input: Record<string, JsonValue>, options?: PluginWebRequestOptions): Promise<JsonValue>;
  };
  /** Present only when the service explicitly owns a durable plugin runner. Core checks each request. */
  readonly pluginOperations?: {
    catalog(query?: Readonly<Record<string, string>>, options?: PluginWebRequestOptions): Promise<JsonValue>;
    history(options?: PluginWebRequestOptions): Promise<JsonValue>;
    execute(input: PluginBusinessRequest, options?: PluginWebRequestOptions): Promise<{ contractVersion: 0; operation: PluginDurableOperation; idempotentReplay: boolean }>;
    inspect(id: string, options?: PluginWebRequestOptions): Promise<JsonValue>;
    lookup(key: string, options?: PluginWebRequestOptions): Promise<JsonValue>;
    stop(id: string, options?: PluginWebRequestOptions): Promise<JsonValue>;
  };
}
export interface PluginWebHost {
  openRun(runId: string): void;
  openArtifactLineage(artifactId: string): void;
  sendToStudio(draft?: {
    readonly mode?: 'edit' | 'generate' | 'video' | 'video-i2v' | 'video-s2v' | 'tts' | 'transcribe' | 'music' | 'vision' | 'ocr' | 'locate' | 'summarize';
    readonly artifactId?: string;
    readonly audioArtifactId?: string;
    readonly modelRef?: string;
    readonly prompt?: string;
    readonly label?: string;
  }): void;
  sendToLocalTool(tool: 'crop' | 'diff' | 'html' | 'mux' | 'plugins', options?: { readonly artifactId?: string; readonly secondArtifactId?: string }): void;
}
/** Same-origin trusted modules; Shadow DOM is a style boundary, not a security sandbox. */
export interface PluginWebContext<Container = unknown> {
  readonly container: Container;
  readonly signal: AbortSignal;
  readonly dependency: PluginDependency;
  readonly session: PluginWebSession;
  readonly api: PluginWebApi;
  readonly host?: PluginWebHost;
  readonly theme: { current(): PluginTheme; subscribe(listener: (theme: PluginTheme) => void): () => void };
}
export interface PluginPageModule<Container = unknown> { mount(context: PluginWebContext<Container>): void | (() => void) | Promise<void | (() => void)>; }
export interface PluginSettingsModule<Container = unknown> extends PluginPageModule<Container> {}
export interface PluginRendererModule<Container = unknown> {
  mount(context: PluginWebContext<Container> & { readonly artifact: PluginArtifact }): void | (() => void) | Promise<void | (() => void)>;
}
