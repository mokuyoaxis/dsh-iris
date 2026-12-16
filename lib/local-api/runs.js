import { isAudioRecipe } from '../audio-flow-input.js';
import { CORE_CAPABILITY_GROUPS } from '../core-capability-catalog.js';
import { runArtifactRoles } from '../core-lineage.js';
import { flowStep, scanFlowRuns } from '../flow-store.js';
import { projectLocalApiRunSummary } from '../local-api-projection.js';
import { isMusicRecipe } from '../music-flow-input.js';
import { isVideoRecipe } from '../video-flow-input.js';
import { isVisionRecipe } from '../vision-flow-input.js';
import { ARTIFACT, RUN, fail, json } from './http.js';

export const GALLERY_SEARCH_ALIASES = Object.freeze({
  'image-edit/v0': '图片流程',
  'image-generate/v0': '图片流程',
  'speech/v0': 'VOICE',
  'video-generate/v0': '视频生成 T2V',
  'vision/v0': '看图问答'
});

export const RUN_SEARCH_LABELS = new Map(CORE_CAPABILITY_GROUPS.filter(group => group.recipe).map(group => [
  group.recipe, [group.id, group.title, group.label, group.shortTitle, GALLERY_SEARCH_ALIASES[group.recipe]].filter(Boolean).join(' ').toLowerCase()
]));

export function matchesRunSearch(run, search) {
  return [
    run.id,
    run.recipe,
    run.input.model_ref,
    flowStep(run)?.taskId,
    run.source?.artifactId,
    run.output?.artifactId,
    run.comparison?.artifactId,
    run.report?.artifactId,
    run.selection?.artifactId,
    run.retriedFrom?.runId,
    run.retriedFrom?.taskId,
    run.retriedFrom?.artifactId,
    ...(run.sources || []).map(source => source.artifactId)
  ].some(value => value?.toLowerCase().includes(search))
    || Boolean(RUN_SEARCH_LABELS.get(run.recipe)?.includes(search));
}

function searchSummary(run, artifactId) {
  const summary = projectLocalApiRunSummary(run);
  if (!artifactId) return summary;
  const roles = runArtifactRoles(run).get(artifactId) ?? [];
  // A retry reference explains a search hit without adding a lineage edge.
  if (run.retriedFrom?.artifactId === artifactId) roles.push('retried-from');
  if (roles.length) summary.matchRoles = roles;
  return summary;
}

export function matchesRunKind(run, kind) {
  return kind === 'all'
    || kind === 'image' && !isAudioRecipe(run.recipe) && !isMusicRecipe(run.recipe) && !isVisionRecipe(run.recipe) && !isVideoRecipe(run.recipe)
    || kind === 'video' && isVideoRecipe(run.recipe)
    || kind === 'music' && isMusicRecipe(run.recipe)
    || kind === 'speech' && run.recipe === 'speech/v0'
    || kind === 'transcribe' && run.recipe === 'transcribe/v0'
    || kind === 'vision' && run.recipe === 'vision/v0'
    || kind === 'ocr' && run.recipe === 'ocr/v0'
    || kind === 'locate' && run.recipe === 'locate/v0'
    || kind === 'summarize' && run.recipe === 'summarize/v0';
}

export function createRunsListHandler(ctx) {
  async function listRuns(request, response, url, caller) {
    const rawSearch = url.searchParams.get('q');
    if (rawSearch !== null && !caller.owner) fail('IRIS_CONNECTION_CAPABILITY_DENIED', '只有工作台所有者可以搜索流程', 403);
    if (rawSearch?.length > 128) fail('IRIS_API_INPUT_INVALID', '搜索词最多 128 个字符');
    const search = rawSearch?.trim().toLowerCase();
    const limitText = url.searchParams.get('limit') ?? '20';
    if (!/^(?:[1-9]|[12][0-9]|30)$/.test(limitText)) fail('IRIS_API_INPUT_INVALID', 'limit 必须是 1–30 的整数');
    const cursor = url.searchParams.get('cursor');
    if (cursor !== null && !RUN.test(cursor)) fail('IRIS_API_INPUT_INVALID', '游标无效');
    const selection = url.searchParams.get('selection') ?? 'all';
    if (!['all', 'selected', 'unselected'].includes(selection)) fail('IRIS_API_INPUT_INVALID', '选择筛选无效');
    const kind = url.searchParams.get('kind') ?? 'all';
    if (!['all', 'image', 'speech', 'transcribe', 'music', 'video', 'vision', 'ocr', 'locate', 'summarize'].includes(kind)) fail('IRIS_API_INPUT_INVALID', '作品类别无效');
    if (response.destroyed) return;
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableFinished) controller.abort(); };
    response.once('close', disconnect);
    let runs;
    try {
      runs = await ctx.application.run('reader', runtime => runtime.run('inspect', ({ dataRoot, signal }) =>
        scanFlowRuns(dataRoot, signal)), { signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted && error.name === 'AbortError') return;
      throw error;
    } finally { response.off('close', disconnect); }
    const records = runs.filter(run => ctx.auth.allowsRun(caller, run) && matchesRunKind(run, kind) && (!search || matchesRunSearch(run, search)));
    const selected = records.filter(run => Boolean(run.selection)).length;
    const counts = { all: records.length, selected, unselected: records.length - selected };
    const ordered = records.filter(run => selection === 'all' || Boolean(run.selection) === (selection === 'selected'))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const index = cursor === null ? 0 : ordered.findIndex(run => run.id === cursor) + 1;
    if (cursor !== null && index === 0) fail('IRIS_API_INPUT_INVALID', '游标已失效，请重新读取列表');
    const page = ordered.slice(index, index + Number(limitText));
    const artifactId = ARTIFACT.test(search) ? search : null;
    return await json(request, response, { contractVersion: 0, total: ordered.length, counts,
      runs: page.map(run => searchSummary(run, artifactId)), nextCursor: index + page.length < ordered.length ? page.at(-1).id : null });
  }

  return Object.freeze({ listRuns });
}
