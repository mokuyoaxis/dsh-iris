import crypto from 'node:crypto';
import { inspectCoreArtifactMetadata } from '../core-artifacts.js';
import { CORE_CAPABILITY_GROUPS } from '../core-capability-catalog.js';
import { listFlowRuns, readFlowRun } from '../flow-store.js';
import { hasPluginSelection } from '../plugin-selection.js';
import { isPluginSourceArtifact, pluginOperationAllowedInputKinds } from '../plugin-source-image.js';
import { ARTIFACT, LocalApiError, digest, fail, headerCount, json, query, readSmallJson } from './http.js';

export function createLocalApiAuth(ctx) {
  let loginTicket = null;
  const browserSessions = new Set();

  function clearSessions() {
    loginTicket = null;
    browserSessions.clear();
  }

  function issueLoginLink() {
    const ticket = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + 10 * 60 * 1000;
    loginTicket = { digest: digest(ticket), expiresAt };
    return { loginUrl: ctx.origin + '/#login=' + ticket, loginExpiresAt: new Date(expiresAt).toISOString() };
  }

  function redeemLoginLink(ticket) {
    if (!loginTicket || Date.now() >= loginTicket.expiresAt || !crypto.timingSafeEqual(digest(ticket), loginTicket.digest)) {
      fail('IRIS_WEB_LOGIN_EXPIRED', '登录链接已失效或已使用，请从启动终端获取新链接，或展开备用登录', 401);
    }
    if (browserSessions.size >= 32) fail('IRIS_WEB_LOGIN_LIMIT', '本次服务的浏览器登录已达上限，请使用备用 Token 登录', 429);
    // Consume synchronously, before any response I/O; concurrent redemption can succeed only once.
    loginTicket = null;
    const accessToken = crypto.randomBytes(32).toString('base64url');
    browserSessions.add(digest(accessToken).toString('hex'));
    return { accessToken };
  }

  function authorizeOrigin(request, documentNavigation = false) {
    const headers = request.headers;
    if (headerCount(request, 'host') !== 1 || headers.host !== new URL(ctx.origin).host) {
      fail('IRIS_API_HOST_DENIED', '请求地址不可信，请使用启动时给出的本机地址', 403);
    }
    if (headerCount(request, 'origin') > 1 || (headers.origin !== undefined && headers.origin !== ctx.origin)
        || (headers['sec-fetch-site'] !== undefined && !['same-origin', 'none'].includes(headers['sec-fetch-site'])
          && !(documentNavigation && headers['sec-fetch-mode'] === 'navigate' && headers['sec-fetch-dest'] === 'document'))) {
      fail('IRIS_API_ORIGIN_DENIED', '请求来源不可信', 403);
    }
  }

  function authorize(request) {
    authorizeOrigin(request);
    const headers = request.headers;
    const match = headerCount(request, 'authorization') === 1 && /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(headers.authorization || '');
    if (match && headerCount(request, 'iris-connection-id') === 1 && ctx.connections) {
      return { connectionId: ctx.connections.identify(headers['iris-connection-id'], match[1]), runtimeInstanceId: headers['iris-runtime-id'] };
    }
    if (!match || !crypto.timingSafeEqual(digest(match[1]), ctx.tokenDigest) && !browserSessions.has(digest(match[1]).toString('hex')) && !ctx.browserAuth?.authenticate(match[1])) {
      fail('IRIS_API_AUTH_REQUIRED', ctx.browserAuth ? '请用访问口令重新登录工作台' : '需要有效的本机会话 Token', 401);
    }
    if (headers['iris-connection-id'] !== undefined || headers['iris-runtime-id'] !== undefined) fail('IRIS_API_AUTH_REQUIRED', '连接头字段无效', 401);
    return { owner: true };
  }

  function scope(caller, required, tool) {
    if (!ctx.availableScopes.includes(required)) fail('IRIS_API_READ_ONLY', '此服务没有开启该操作', 405);
    return caller.owner ? ctx.availableScopes : ctx.connections.authorize(caller.connectionId, caller.runtimeInstanceId, required, tool);
  }

  function allowsRun(caller, run) {
    return caller.owner || CORE_CAPABILITY_GROUPS.some(group => group.recipe === run.recipe
      && ctx.connections.selection(caller.connectionId, caller.runtimeInstanceId).capabilities.includes(group.id));
  }

  async function requireFlowCapability(caller, runId) {
    if (caller.owner) return;
    const run = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => readFlowRun(dataRoot, runId)));
    if (!allowsRun(caller, run)) {
      fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此连接未选择原流程所需的媒体能力', 403);
    }
  }

  function requirePluginChoice(caller, dependency) {
    if (!caller.owner && !hasPluginSelection(ctx.connections.selection(caller.connectionId, caller.runtimeInstanceId).pluginOperations || [], dependency)) {
      fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此连接没有选择该业务及准确版本', 403);
    }
  }

  async function requireOperationCapability(caller, operation) {
    if (operation.action === 'plugin.execute') return requirePluginChoice(caller, operation.dependency);
    return requireFlowCapability(caller, operation.runId);
  }

  async function verifyArtifactCapability(caller, artifactId, state) {
    const metadata = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => inspectCoreArtifactMetadata(dataRoot, artifactId)));
    scope(caller, 'read'); // A revocation during the metadata read invalidates the original handshake too.
    const selection = ctx.connections.selection(caller.connectionId, caller.runtimeInstanceId);
    const localDerived = ['crop', 'pixel-diff', 'video-frame', 'muxed-video'].includes(metadata.kind);
    const parents = localDerived || state.checkReferencedSources
      ? metadata.relations.filter(rel => ['derived-from', 'frame-of'].includes(rel.type) && ARTIFACT.test(rel.artifactId)) : [];
    const additionalSources = state.checkReferencedSources ? parents : [];
    if ((selection.pluginOperations || []).some(pin => ctx.selectedOperations.some(item => hasPluginSelection([pin], item.dependency) && item.artifactInputs?.length && isPluginSourceArtifact(metadata, pluginOperationAllowedInputKinds(item))))) return additionalSources;
    if (metadata.metadata?.pluginOperationId) {
      const record = await ctx.application.execute('operation.inspect', { id: metadata.metadata.pluginOperationId });
      requirePluginChoice(caller, record.operation.dependency);
      return additionalSources;
    }
    const references = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot }) => listFlowRuns(dataRoot)))
      .then(runs => runs.filter(run => [run.source, ...(run.sources || []), run.output, run.comparison, run.selection, run.report].some(ref => ref?.artifactId === artifactId)));
    if (references.length) {
      if (!references.some(run => allowsRun(caller, run))) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此作品所属流程的媒体能力未被选择', 403);
      return additionalSources;
    }
    // Delivery can commit a Task artifact before the Run's output checkpoint is saved.
    if (metadata.metadata?.taskId) {
      const task = await ctx.application.execute('task.inspect', { task_id: metadata.metadata.taskId });
      if (task.task.flowBinding) {
        await requireFlowCapability(caller, task.task.flowBinding.runId);
        return additionalSources;
      }
    }
    // Local-media derived artifacts inherit capability authorization from all their source artifacts.
    if (localDerived && parents.length) return parents;
    // Unbound imports use the existing media/tool grant. Plugin control tools
    // alone only grant the declared eligible source images handled above.
    if (CORE_CAPABILITY_GROUPS.some(group => selection.capabilities.includes(group.id)
        && (metadata.mediaType.startsWith('image/')
          ? (['image', 'vision', 'local-media'].includes(group.media)
            || ['video-i2v', 'video-s2v'].includes(group.id)
            || group.media === 'html-render' && metadata.kind === 'html-screenshot')
          : metadata.mediaType.startsWith('video/') ? group.media === 'video'
            : metadata.mediaType.startsWith('audio/') ? (group.requiresAudio || group.id === 'video-s2v')
              : metadata.mediaType === 'text/plain' && group.media === 'transcribe'))) return additionalSources;
    fail('IRIS_CONNECTION_CAPABILITY_DENIED', '此连接没有选择该作品的媒体功能或图片来源用途', 403);
  }

  function artifactAuthorization(checkReferencedSources = false) {
    return { active: new Set(), verified: new Set(), visited: 0, checkReferencedSources };
  }

  async function requireArtifactCapability(caller, artifactId, state = artifactAuthorization()) {
    if (caller.owner || state.verified.has(artifactId)) return;
    if (state.active.has(artifactId) || state.active.size >= 16 || state.visited >= 64) {
      fail('IRIS_CONNECTION_CAPABILITY_DENIED', '作品派生链过深或存在循环', 403);
    }
    state.active.add(artifactId);
    state.visited++;
    try {
      const parents = await verifyArtifactCapability(caller, artifactId, state);
      for (const parent of parents) await requireArtifactCapability(caller, parent.artifactId, state);
      state.verified.add(artifactId);
    } finally {
      state.active.delete(artifactId);
    }
  }

  async function handleWorkbenchAuthRoutes(request, response) {
    const pathname = request.url.split('?')[0];
    const passwordPath = ctx.browserAuth && /^\/api\/v0\/workbench\/(auth|setup|password-login|logout|setup-link|password-reset)$/.exec(pathname);
    if (passwordPath) {
      authorizeOrigin(request); query(new URL(request.url, ctx.origin));
      const action = passwordPath[1];
      if (action === 'auth') {
        if (!['GET', 'HEAD'].includes(request.method)) throw Object.assign(new LocalApiError('IRIS_API_METHOD_DENIED', '登录状态仅支持 GET/HEAD', 405), { allow: 'GET, HEAD' });
        if (request.headers['transfer-encoding'] !== undefined || request.headers['content-length'] && request.headers['content-length'] !== '0') fail('IRIS_API_INPUT_INVALID', '登录状态请求不接受正文');
        await json(request, response, { contractVersion: 0, ...ctx.browserAuth.info() });
        return true;
      }
      if (request.method !== 'POST') fail('IRIS_API_METHOD_DENIED', '登录操作仅支持 POST', 405);
      const control = ['setup-link', 'password-reset'].includes(action);
      if (control) {
        const match = headerCount(request, 'authorization') === 1 && /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization || '');
        if (!match || !crypto.timingSafeEqual(digest(match[1]), ctx.tokenDigest)
            || request.headers['iris-connection-id'] !== undefined || request.headers['iris-runtime-id'] !== undefined) {
          fail('IRIS_API_AUTH_REQUIRED', '此操作需要本机工作台控制权限，请通过 CLI 执行', 401);
        }
      } else if (request.headers.origin !== ctx.origin) fail('IRIS_API_ORIGIN_DENIED', '请在当前工作台页面登录或退出', 403);
      const value = await readSmallJson(request, ctx.isOpen, 1024);
      const keys = action === 'setup' ? ['ticket', 'password', 'remember'] : action === 'password-login' ? ['password', 'remember'] : [];
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
        fail('IRIS_API_INPUT_INVALID', '登录请求字段无效');
      }
      if (action === 'setup') { await json(request, response, { contractVersion: 0, ...await ctx.browserAuth.setup(value) }); return true; }
      if (action === 'password-login') { await json(request, response, { contractVersion: 0, ...await ctx.browserAuth.login(value) }); return true; }
      if (action === 'logout') {
        const match = headerCount(request, 'authorization') === 1 && /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization || '');
        if (!match) fail('IRIS_API_AUTH_REQUIRED', '需要当前浏览器会话', 401);
        await json(request, response, { contractVersion: 0, ...ctx.browserAuth.logout(match[1]) });
        return true;
      }
      if (action === 'password-reset') await ctx.browserAuth.reset();
      await json(request, response, { contractVersion: 0, setupUrl: ctx.browserAuth.setupLink(ctx.origin) });
      return true;
    }
    const loginPath = ctx.serveWorkbench && /^\/api\/v0\/workbench\/(login|login-link)$/.exec(pathname);
    if (loginPath) {
      authorizeOrigin(request); query(new URL(request.url, ctx.origin));
      if (ctx.browserAuth) fail('IRIS_WEB_PASSWORD_REQUIRED', '请在工作台普通地址用访问口令登录；首次设置可运行 web login --data-root', 409);
      if (request.method !== 'POST') fail('IRIS_API_METHOD_DENIED', '登录入口仅接受 POST', 405);
      if (loginPath[1] === 'login') {
        if (request.headers.origin !== ctx.origin) fail('IRIS_API_ORIGIN_DENIED', '请在本机工作台打开登录链接', 403);
      } else if (!authorize(request).owner) fail('IRIS_API_AUTH_REQUIRED', '只有工作台所有者可以获取登录链接', 403);
      const value = await readSmallJson(request, ctx.isOpen, 256);
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== (loginPath[1] === 'login' ? 1 : 0)
          || loginPath[1] === 'login' && (typeof value.ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.ticket))) {
        fail('IRIS_API_INPUT_INVALID', '登录请求无效');
      }
      await json(request, response, { contractVersion: 0, ...(loginPath[1] === 'login' ? redeemLoginLink(value.ticket) : issueLoginLink()) });
      return true;
    }
    return false;
  }

  return Object.freeze({
    clearSessions,
    issueLoginLink,
    redeemLoginLink,
    authorizeOrigin,
    authorize,
    scope,
    allowsRun,
    requireFlowCapability,
    requirePluginChoice,
    requireOperationCapability,
    artifactAuthorization,
    requireArtifactCapability,
    handleWorkbenchAuthRoutes
  });
}
