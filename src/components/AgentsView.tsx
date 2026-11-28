import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  HelpCircle,
  Layers,
  Mail,
  Mic,
  Play,
  Plus,
  Presentation,
  Send,
  Sparkles,
  Trash2,
  Webhook,
  Wrench,
} from 'lucide-react';
import {
  createConnectorApi,
  createWorkflowApi,
  deleteAgentRunApi,
  deleteConnectorApi,
  deleteWorkflowApi,
  resumeAgentRunApi,
  runDirectAgentApi,
  runWorkflowApi,
  testConnectorApi,
  toggleConnectorApi,
} from '../api/client';
import type {
  AgentDeliverableKind,
  AgentRun,
  AgentStepType,
  AgentWorkflowCadence,
  AppConnectorKind,
  ArgonState,
} from '../types/argon';
import {
  buildMailtoHref,
  downloadCsvFile,
  downloadExcelWorkbook,
  downloadMarkdownFile,
  downloadPptxDeck,
} from '../utils/exportDeliverables';

interface AgentsViewProps {
  state: ArgonState;
  onStateUpdate: (state: ArgonState) => void;
  onSpeakToArgon: () => void;
}

type StudioTab = 'studio' | 'builder' | 'connectors';

const DELIVERABLE_META: Record<
  AgentDeliverableKind,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  email: { label: 'Email Draft', icon: Mail },
  ppt: { label: 'PowerPoint (.pptx)', icon: Presentation },
  homework: { label: 'Homework / Study', icon: Wrench },
  spreadsheet: { label: 'Spreadsheet (.xlsx)', icon: FileSpreadsheet },
  research: { label: 'Web Research', icon: Globe },
  report: { label: 'Briefing Report', icon: Layers },
};

const STEP_TYPE_LABELS: Record<AgentStepType, string> = {
  analyze_memory: 'Analyze Profile, Memory & Past Experience',
  ask_clarification: 'Ask Clarifying Questions',
  web_search: 'Search Online (Google Search)',
  url_extract: 'Extract Data from Source URLs',
  generate_deliverable: 'Generate Deliverable Artifact',
  dispatch_connector: 'Send Output to Connected Apps',
};

const CONNECTOR_LABELS: Record<AppConnectorKind, string> = {
  codex: 'Codex / Local Agent',
  chatgpt: 'ChatGPT / OpenAI Bridge',
  sheets: 'Google Sheets Script',
  email_webhook: 'Email Automation Webhook',
  slack: 'Slack / Discord Channel',
  custom_webhook: 'Custom REST Webhook',
};

export function AgentsView({
  state,
  onStateUpdate,
  onSpeakToArgon,
}: AgentsViewProps) {
  const [tab, setTab] = useState<StudioTab>('studio');
  const [error, setError] = useState<string | null>(null);

  // Direct Agent Runner state
  const [directKind, setDirectKind] = useState<AgentDeliverableKind>('email');
  const [directPrompt, setDirectPrompt] = useState('');
  const [directUrls, setDirectUrls] = useState('');
  const [directAsk, setDirectAsk] = useState(false);
  const [directConnectorIds, setDirectConnectorIds] = useState<string[]>([]);
  const [runningDirect, setRunningDirect] = useState(false);
  const [runningWorkflowId, setRunningWorkflowId] = useState<string | null>(null);

  // Clarification answers map keyed by runId
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [resumingRunId, setResumingRunId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Workflow Builder From-Scratch state
  const [wfName, setWfName] = useState('');
  const [wfDescription, setWfDescription] = useState('');
  const [wfKind, setWfKind] = useState<AgentDeliverableKind>('research');
  const [wfCadence, setWfCadence] = useState<AgentWorkflowCadence>('weekly');
  const [wfUrls, setWfUrls] = useState('');
  const [wfAskBeforeRun, setWfAskBeforeRun] = useState(true);
  const [wfConnectorIds, setWfConnectorIds] = useState<string[]>([]);
  const [wfSteps, setWfSteps] = useState<
    { type: AgentStepType; title: string; instruction: string }[]
  >([
    {
      type: 'analyze_memory',
      title: 'Analyze Experience & Interests',
      instruction: 'Read profile, stored memories, and past goals.',
    },
    {
      type: 'ask_clarification',
      title: 'Ask Targeted Follow-Ups',
      instruction: 'Check missing preferences before finalizing.',
    },
    {
      type: 'web_search',
      title: 'Search Online Sources',
      instruction: 'Gather current, verified facts and URLs.',
    },
    {
      type: 'generate_deliverable',
      title: 'Synthesize Output',
      instruction: 'Generate structured table, deck, or report.',
    },
  ]);
  const [savingWorkflow, setSavingWorkflow] = useState(false);

  // Connector Builder state
  const [connName, setConnName] = useState('');
  const [connKind, setConnKind] = useState<AppConnectorKind>('codex');
  const [connUrl, setConnUrl] = useState('');
  const [connHeaderName, setConnHeaderName] = useState('');
  const [connHeaderValue, setConnHeaderValue] = useState('');
  const [savingConn, setSavingConn] = useState(false);
  const [testingConnId, setTestingConnId] = useState<string | null>(null);

  function loadPortfolioBlueprint() {
    setWfName('Portfolio Competition Scout');
    setWfDescription(
      'Find upcoming competitions, hackathons, and research challenges worth pursuing for my portfolio based on my skills, past experiences, and interests. Ask clarifying questions if needed, rank opportunities by fit, and output a comparison spreadsheet + brief.',
    );
    setWfKind('spreadsheet');
    setWfCadence('monthly');
    setWfAskBeforeRun(true);
    setWfUrls('');
    setWfSteps([
      {
        type: 'analyze_memory',
        title: 'Inspect Past Experience & Skills',
        instruction: 'Review stored profile, system setup, and goals.',
      },
      {
        type: 'ask_clarification',
        title: 'Confirm Track & Team Preferences',
        instruction: 'Ask what domain, difficulty, and format the student wants this month.',
      },
      {
        type: 'web_search',
        title: 'Search Active Competitions Online',
        instruction: 'Search current hackathons, student competitions, deadlines, and prizes.',
      },
      {
        type: 'generate_deliverable',
        title: 'Build Ranked Competition Sheet',
        instruction: 'Generate competition analysis + exportable .xlsx table.',
      },
    ]);
    setTab('builder');
  }

  function loadWeeklyRecapBlueprint() {
    setWfName('Weekly Data Extraction & Recap Sheet');
    setWfDescription(
      'Extract key updates, deadlines, and metrics from my supplied source URLs and web search, summarize trends concisely, and generate a finished weekly spreadsheet ready for export and connected apps.',
    );
    setWfKind('spreadsheet');
    setWfCadence('weekly');
    setWfAskBeforeRun(false);
    setWfSteps([
      {
        type: 'url_extract',
        title: 'Extract Data from Source URLs',
        instruction: 'Pull structured data points from supplied links.',
      },
      {
        type: 'analyze_memory',
        title: 'Compare Against Student Goals',
        instruction: 'Highlight what matters for current semester priorities.',
      },
      {
        type: 'generate_deliverable',
        title: 'Build Finished Recap Spreadsheet',
        instruction: 'Generate clean columns and weekly rows ready for .xlsx download.',
      },
      {
        type: 'dispatch_connector',
        title: 'Send to Connected Apps',
        instruction: 'POST structured recap payload to enabled webhooks.',
      },
    ]);
    setTab('builder');
  }

  async function handleRunDirectAgent(e: React.FormEvent) {
    e.preventDefault();
    if (!directPrompt.trim()) return;
    setError(null);
    setRunningDirect(true);
    try {
      const urls = directUrls
        .split(/[\n,]+/)
        .map((u) => u.trim())
        .filter((u) => /^https?:\/\//i.test(u));
      const res = await runDirectAgentApi({
        prompt: directPrompt.trim(),
        deliverableKind: directKind,
        sourceUrls: urls,
        connectorIds: directConnectorIds,
        askClarification: directAsk,
      });
      onStateUpdate(res.state);
      setDirectPrompt('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent execution failed.');
    } finally {
      setRunningDirect(false);
    }
  }

  async function handleRunWorkflow(workflowId: string) {
    setError(null);
    setRunningWorkflowId(workflowId);
    try {
      const res = await runWorkflowApi(workflowId);
      onStateUpdate(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workflow failed.');
    } finally {
      setRunningWorkflowId(null);
    }
  }

  async function handleResumeRun(runId: string) {
    const answers = (answerDrafts[runId] ?? '').trim();
    if (!answers) return;
    setError(null);
    setResumingRunId(runId);
    try {
      const res = await resumeAgentRunApi(runId, answers);
      onStateUpdate(res.state);
      setAnswerDrafts((prev) => {
        const next = { ...prev };
        delete next[runId];
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resume agent run.');
    } finally {
      setResumingRunId(null);
    }
  }

  async function handleCreateWorkflow(e: React.FormEvent) {
    e.preventDefault();
    if (!wfName.trim() || !wfDescription.trim()) return;
    setError(null);
    setSavingWorkflow(true);
    try {
      const sourceUrls = wfUrls
        .split(/[\n,]+/)
        .map((u) => u.trim())
        .filter((u) => /^https?:\/\//i.test(u));
      const res = await createWorkflowApi({
        name: wfName.trim(),
        description: wfDescription.trim(),
        deliverableKind: wfKind,
        cadence: wfCadence,
        sourceUrls,
        askBeforeRun: wfAskBeforeRun,
        steps: wfSteps,
        connectorIds: wfConnectorIds,
      });
      onStateUpdate(res.state);
      setWfName('');
      setWfDescription('');
      setWfUrls('');
      setTab('studio');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save workflow.');
    } finally {
      setSavingWorkflow(false);
    }
  }

  async function handleDeleteWorkflow(id: string) {
    setError(null);
    try {
      const res = await deleteWorkflowApi(id);
      onStateUpdate(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete workflow.');
    }
  }

  async function handleCreateConnector(e: React.FormEvent) {
    e.preventDefault();
    if (!connName.trim() || !connUrl.trim()) return;
    setError(null);
    setSavingConn(true);
    try {
      const res = await createConnectorApi({
        name: connName.trim(),
        kind: connKind,
        endpointUrl: connUrl.trim(),
        authHeaderName: connHeaderName.trim(),
        authHeaderValue: connHeaderValue.trim(),
      });
      onStateUpdate(res.state);
      setConnName('');
      setConnUrl('');
      setConnHeaderName('');
      setConnHeaderValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add connector.');
    } finally {
      setSavingConn(false);
    }
  }

  async function handleTestConnector(id: string) {
    setError(null);
    setTestingConnId(id);
    try {
      const res = await testConnectorApi(id);
      onStateUpdate(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connector ping failed.');
    } finally {
      setTestingConnId(null);
    }
  }

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Clipboard blocked
    }
  }

  function renderDeliverable(run: AgentRun) {
    return (
      <div className="space-y-4">
        {/* Step Pipeline Trace */}
        {run.stepLogs.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {run.stepLogs.map((log, i) => (
              <span
                key={`${run.id}-log-${i}`}
                title={log.detail}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] ${
                  log.status === 'done'
                    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                    : log.status === 'active'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                <CheckCircle2 className="h-3 w-3 shrink-0" />
                <span>{log.step}</span>
              </span>
            ))}
          </div>
        )}

        {/* Email Draft Card */}
        {run.emailDraft && (
          <div className="rounded-xl border border-[#2A2029] bg-[#0D121C] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A2029] pb-3">
              <div>
                <p className="text-xs text-[#94A3B8]">
                  To: <span className="text-[#F1F5F9]">{run.emailDraft.to || '(Specify recipient)'}</span>
                </p>
                <p className="mt-0.5 text-sm font-medium text-[#F1F5F9]">
                  Subject: {run.emailDraft.subject}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={buildMailtoHref(run.emailDraft)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#DC2626]"
                >
                  <Send className="h-3.5 w-3.5" />
                  Open in Mail App
                </a>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      `email-${run.id}`,
                      `Subject: ${run.emailDraft!.subject}\n\n${run.emailDraft!.body}`,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1C2538]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  {copiedId === `email-${run.id}` ? 'Copied' : 'Copy Email'}
                </button>
              </div>
            </div>
            <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#CBD5E1]">
              {run.emailDraft.body}
            </pre>
          </div>
        )}

        {/* PowerPoint Deck Preview + Real .pptx Download */}
        {run.slides && run.slides.length > 0 && (
          <div className="rounded-xl border border-[#2A2029] bg-[#0D121C] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A2029] pb-3">
              <p className="text-xs font-medium text-[#CBD5E1]">
                Generated {run.slides.length}-slide deck
              </p>
              <button
                type="button"
                onClick={() => void downloadPptxDeck(run.title, run.slides!)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#DC2626]"
              >
                <Download className="h-3.5 w-3.5" />
                Download .pptx
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {run.slides.map((slide, idx) => (
                <div
                  key={`${run.id}-slide-${idx}`}
                  className="rounded-lg border border-[#2A2029] bg-[#111622] p-3.5"
                >
                  <p className="font-mono text-[10px] text-[#F87171]">
                    SLIDE {String(idx + 1).padStart(2, '0')}
                  </p>
                  <h4 className="mt-0.5 text-sm font-semibold text-[#F1F5F9]">
                    {slide.title}
                  </h4>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-[#CBD5E1]">
                    {slide.bullets.map((b, bi) => (
                      <li key={bi}>{b}</li>
                    ))}
                  </ul>
                  {slide.speakerNotes && (
                    <p className="mt-2 border-t border-[#2A2029] pt-2 text-[11px] text-[#64748B]">
                      Notes: {slide.speakerNotes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Spreadsheet Table + Real .xlsx & .csv Exports */}
        {run.spreadsheet && run.spreadsheet.columns.length > 0 && (
          <div className="rounded-xl border border-[#2A2029] bg-[#0D121C] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A2029] pb-3">
              <p className="text-xs font-medium text-[#CBD5E1]">
                Sheet: {run.spreadsheet.sheetName} ({run.spreadsheet.rows.length} rows)
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadExcelWorkbook(run.title, run.spreadsheet!)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#DC2626]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .xlsx
                </button>
                <button
                  type="button"
                  onClick={() => downloadCsvFile(run.title, run.spreadsheet!)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1C2538]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .csv
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#2A2029] text-[#94A3B8]">
                    {run.spreadsheet.columns.map((col, ci) => (
                      <th key={ci} className="py-2 pr-4 font-medium whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2A2029]">
                  {run.spreadsheet.rows.map((row, ri) => (
                    <tr key={ri}>
                      {run.spreadsheet!.columns.map((_, ci) => (
                        <td key={ci} className="py-2 pr-4 text-[#CBD5E1] tabular-nums">
                          {row[ci] ?? ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Full Written Work / Homework / Analysis Output */}
        {run.markdownContent && (
          <div className="rounded-xl border border-[#2A2029] bg-[#0D121C] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A2029] pb-2.5">
              <span className="text-xs font-medium text-[#94A3B8]">
                Completed Deliverable Notes
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => copyText(`md-${run.id}`, run.markdownContent)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#33262F] bg-[#161D2C] px-2.5 py-1 text-[11px] font-medium text-[#E2E8F0] hover:bg-[#1C2538]"
                >
                  <Copy className="h-3 w-3" />
                  {copiedId === `md-${run.id}` ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={() => downloadMarkdownFile(run.title, run.markdownContent)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#33262F] bg-[#161D2C] px-2.5 py-1 text-[11px] font-medium text-[#E2E8F0] hover:bg-[#1C2538]"
                >
                  <Download className="h-3 w-3" />
                  .md
                </button>
              </div>
            </div>
            <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#CBD5E1]">
              {run.markdownContent}
            </pre>
          </div>
        )}

        {/* Grounded Live Web Sources */}
        {run.sources.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#64748B]">Grounded sources:</span>
            {run.sources.slice(0, 6).map((src, i) => (
              <a
                key={i}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[#2A2029] bg-[#0D121C] px-2 py-1 text-[11px] text-[#F87171] hover:border-[#EF4444]"
              >
                <span className="max-w-[180px] truncate">{src.title}</span>
                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
              </a>
            ))}
          </div>
        )}

        {/* External Connector Dispatches */}
        {run.dispatchedConnectors.length > 0 && (
          <div className="flex flex-wrap gap-2 text-[11px]">
            {run.dispatchedConnectors.map((dc, i) => (
              <span
                key={i}
                className={`rounded-md border px-2.5 py-1 ${
                  dc.ok
                    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/25 bg-rose-500/10 text-rose-300'
                }`}
              >
                {dc.name}: {dc.statusText}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Studio Header & Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#2A2029] bg-[#111622] px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            Agent & Workflow Studio
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Dispatch real autonomous work (emails, PPT decks, homework, spreadsheets) and build custom multi-step workflows from scratch.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-lg border border-[#2A2029] bg-[#0D121C] p-1">
            {(
              [
                { id: 'studio', label: 'Run & Workflows' },
                { id: 'builder', label: 'Create From Scratch' },
                { id: 'connectors', label: `Connected Apps (${state.connectors.length})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-[#3A1D24] text-[#F87171]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onSpeakToArgon}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#DC2626] whitespace-nowrap"
          >
            <Mic className="h-3.5 w-3.5" />
            Command by Voice
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* SUB-TAB 1: RUN AGENT + SAVED WORKFLOWS + DELIVERABLES */}
      {tab === 'studio' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Direct Work Dispatcher */}
            <section
              aria-label="Run Autonomous AI Agent"
              className="rounded-xl border border-[#2A2029] bg-[#111622] p-6 lg:col-span-7"
            >
              <div className="flex items-center gap-2 border-b border-[#2A2029] pb-4">
                <Bot className="h-4 w-4 text-rose-400" />
                <div>
                  <h3 className="text-sm font-semibold text-[#F1F5F9]">
                    Execute Work Now
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Argon uses live Google Search, your profile memory, and structured artifact generation.
                  </p>
                </div>
              </div>

              <form onSubmit={handleRunDirectAgent} className="mt-4 space-y-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(Object.keys(DELIVERABLE_META) as AgentDeliverableKind[]).map((kind) => {
                    const meta = DELIVERABLE_META[kind];
                    const Icon = meta.icon;
                    const active = directKind === kind;
                    return (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => setDirectKind(kind)}
                        className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          active
                            ? 'border-[#EF4444] bg-[#3A1D24] text-[#F87171]'
                            : 'border-[#2A2029] bg-[#0D121C] text-[#CBD5E1] hover:border-[#334155]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{meta.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label
                    htmlFor="agent-direct-prompt"
                    className="block text-xs font-medium text-[#CBD5E1]"
                  >
                    What should Argon build or automate?
                  </label>
                  <textarea
                    id="agent-direct-prompt"
                    rows={3}
                    value={directPrompt}
                    onChange={(e) => setDirectPrompt(e.target.value)}
                    placeholder={
                      directKind === 'email'
                        ? 'e.g. Draft a concise email to Prof. Martinez asking to join her robotics lab next semester, highlighting my C++ project.'
                        : directKind === 'ppt'
                          ? 'e.g. Build a 6-slide presentation explaining Raft consensus with diagrams and speaker notes.'
                          : directKind === 'homework'
                            ? 'e.g. Solve step-by-step: find the eigenvalues and eigenvectors of [[4, 1], [2, 3]] and explain the intuition.'
                            : directKind === 'spreadsheet'
                              ? 'e.g. Research upcoming AI & systems student hackathons in Q1 2027 and build a ranked comparison spreadsheet.'
                              : 'Describe the research, analysis, or automation task...'
                    }
                    className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="agent-source-urls"
                      className="block text-xs font-medium text-[#94A3B8]"
                    >
                      Source URLs to extract (optional)
                    </label>
                    <input
                      id="agent-source-urls"
                      type="text"
                      value={directUrls}
                      onChange={(e) => setDirectUrls(e.target.value)}
                      placeholder="https://example.com/data, ..."
                      className="mt-1 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
                    />
                  </div>

                  <div className="flex items-end pb-1">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[#CBD5E1]">
                      <input
                        type="checkbox"
                        checked={directAsk}
                        onChange={(e) => setDirectAsk(e.target.checked)}
                        className="h-4 w-4 rounded border-[#334155] bg-[#0D121C] accent-[#EF4444]"
                      />
                      Ask clarifying questions from my memory first
                    </label>
                  </div>
                </div>

                {state.connectors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-[#94A3B8]">Push output to:</span>
                    {state.connectors.map((c) => {
                      const checked = directConnectorIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            setDirectConnectorIds((prev) =>
                              checked ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                            )
                          }
                          className={`rounded-md border px-2.5 py-1 text-[11px] ${
                            checked
                              ? 'border-[#EF4444] bg-[#3A1D24] text-[#F87171]'
                              : 'border-[#33262F] bg-[#0D121C] text-[#94A3B8]'
                          }`}
                        >
                          {c.name}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={runningDirect || !directPrompt.trim()}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {runningDirect ? 'Executing Agent...' : 'Run Agent Now'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('builder')}
                    className="text-xs font-medium text-[#F87171] hover:underline"
                  >
                    Or save as reusable workflow →
                  </button>
                </div>
              </form>
            </section>

            {/* Saved Agentic Workflows */}
            <section
              aria-label="Saved Agentic Workflows"
              className="rounded-xl border border-[#2A2029] bg-[#111622] p-6 lg:col-span-5"
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#2A2029] pb-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#F1F5F9]">
                    Agentic Workflows ({state.workflows.length})
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Repeatable multi-step automations
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('builder')}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#33262F] bg-[#161D2C] px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1C2538]"
                >
                  <Plus className="h-3.5 w-3.5 text-[#F87171]" />
                  From Scratch
                </button>
              </div>

              {state.workflows.length === 0 ? (
                <div className="mt-4 space-y-4">
                  <p className="text-xs leading-relaxed text-[#94A3B8]">
                    No custom workflows saved yet. Create one from scratch, tell Argon by voice, or load a starter pipeline blueprint:
                  </p>
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={loadPortfolioBlueprint}
                      className="flex w-full items-start justify-between gap-3 rounded-lg border border-[#2A2029] bg-[#0D121C] p-3 text-left transition-colors hover:border-[#EF4444]/60"
                    >
                      <div>
                        <p className="text-xs font-semibold text-[#F1F5F9]">
                          Portfolio Competition Scout
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                          Asks what you&apos;re invested in, searches competitions online, outputs ranked spreadsheet
                        </p>
                      </div>
                      <Sparkles className="h-4 w-4 shrink-0 text-[#F87171]" />
                    </button>

                    <button
                      type="button"
                      onClick={loadWeeklyRecapBlueprint}
                      className="flex w-full items-start justify-between gap-3 rounded-lg border border-[#2A2029] bg-[#0D121C] p-3 text-left transition-colors hover:border-[#EF4444]/60"
                    >
                      <div>
                        <p className="text-xs font-semibold text-[#F1F5F9]">
                          Weekly Source-to-Sheet Recap
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                          Extracts data from source URLs every week and pushes finished .xlsx to connected apps
                        </p>
                      </div>
                      <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-400" />
                    </button>
                  </div>
                </div>
              ) : (
                <ul className="mt-4 space-y-3">
                  {state.workflows.map((wf) => (
                    <li
                      key={wf.id}
                      className="rounded-lg border border-[#2A2029] bg-[#0D121C] p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-sm font-semibold text-[#F1F5F9]">
                              {wf.name}
                            </p>
                            <span className="rounded border border-[#33262F] bg-[#161D2C] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#F87171]">
                              {wf.cadence}
                            </span>
                            <span className="rounded border border-[#2A2029] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#94A3B8]">
                              {wf.deliverableKind}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs text-[#94A3B8]">
                            {wf.description}
                          </p>
                          <p className="mt-1.5 text-[11px] text-[#64748B]">
                            {wf.steps.length} steps
                            {wf.askBeforeRun ? ' · Interactive Q&A' : ''}
                            {wf.nextRunDue ? ` · Next due ${wf.nextRunDue}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={runningWorkflowId === wf.id}
                            onClick={() => handleRunWorkflow(wf.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-[#EF4444] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50"
                          >
                            <Play className="h-3 w-3" />
                            {runningWorkflowId === wf.id ? 'Running...' : 'Run'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteWorkflow(wf.id)}
                            aria-label={`Delete workflow ${wf.name}`}
                            className="rounded-md p-1.5 text-[#94A3B8] hover:bg-rose-500/15 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Agent Deliverables & Clarification Runs */}
          <section
            aria-label="Agent Output History"
            className="space-y-4"
          >
            <h3 className="text-sm font-semibold text-[#F1F5F9]">
              Completed Work & Active Runs ({state.agentRuns.length})
            </h3>

            {state.agentRuns.length === 0 ? (
              <div className="rounded-xl border border-[#2A2029] bg-[#111622] px-6 py-10 text-center">
                <p className="text-sm text-[#94A3B8]">
                  No agent deliverables yet. Ask Argon to draft an email, build a .pptx slide deck, solve homework, or run a workflow.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {state.agentRuns.map((run) => (
                  <article
                    key={run.id}
                    className="rounded-xl border border-[#2A2029] bg-[#111622] p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#2A2029] pb-3.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded border border-[#33262F] bg-[#0D121C] px-2 py-0.5 font-mono text-[10px] uppercase text-[#F87171]">
                            {run.deliverableKind}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[10px] uppercase ${
                              run.status === 'completed'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : run.status === 'needs_input'
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {run.status === 'needs_input' ? 'Awaiting Clarification' : run.status}
                          </span>
                          <h4 className="text-base font-semibold text-[#F1F5F9]">
                            {run.title}
                          </h4>
                        </div>
                        <p className="mt-1 text-xs text-[#CBD5E1]">{run.summary}</p>
                      </div>

                      <button
                        type="button"
                        onClick={async () => {
                          const res = await deleteAgentRunApi(run.id);
                          onStateUpdate(res.state);
                        }}
                        aria-label={`Delete agent run ${run.title}`}
                        className="rounded-md p-1.5 text-[#94A3B8] hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Interactive Clarification Card when status === 'needs_input' */}
                    {run.status === 'needs_input' && (
                      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                          <HelpCircle className="h-4 w-4" />
                          <span>Argon analyzed your memory and wants quick clarity before executing:</span>
                        </div>
                        <ul className="list-disc space-y-1 pl-5 text-xs text-[#F1F5F9]">
                          {run.questions.map((q, qi) => (
                            <li key={qi}>{q}</li>
                          ))}
                        </ul>
                        <div className="flex flex-wrap gap-2">
                          <input
                            type="text"
                            value={answerDrafts[run.id] ?? ''}
                            onChange={(e) =>
                              setAnswerDrafts((prev) => ({
                                ...prev,
                                [run.id]: e.target.value,
                              }))
                            }
                            placeholder="Reply with your skills, focus, or preferences..."
                            className="min-w-[240px] flex-1 rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={resumingRunId === run.id || !(answerDrafts[run.id] ?? '').trim()}
                            onClick={() => handleResumeRun(run.id)}
                            className="rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50"
                          >
                            {resumingRunId === run.id ? 'Executing...' : 'Continue Workflow'}
                          </button>
                        </div>
                      </div>
                    )}

                    {run.status === 'error' && (
                      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
                        {run.errorMessage || 'This agent run could not be completed.'}
                      </div>
                    )}

                    {run.status === 'completed' && renderDeliverable(run)}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* SUB-TAB 2: CREATE WORKFLOW FROM SCRATCH */}
      {tab === 'builder' && (
        <section
          aria-label="Workflow Builder From Scratch"
          className="rounded-xl border border-[#2A2029] bg-[#111622] p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A2029] pb-4">
            <div>
              <h3 className="text-base font-semibold text-[#F1F5F9]">
                Build Agentic Workflow From Scratch
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Chain memory analysis, clarifying questions, web search, URL extraction, deliverable generation, and app webhooks.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={loadPortfolioBlueprint}
                className="rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#1C2538]"
              >
                Load Portfolio Scout Blueprint
              </button>
              <button
                type="button"
                onClick={loadWeeklyRecapBlueprint}
                className="rounded-lg border border-[#33262F] bg-[#161D2C] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#1C2538]"
              >
                Load Weekly Sheet Recap Blueprint
              </button>
            </div>
          </div>

          <form onSubmit={handleCreateWorkflow} className="mt-5 space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="wf-name" className="block text-xs font-medium text-[#CBD5E1]">
                  Workflow Name
                </label>
                <input
                  id="wf-name"
                  type="text"
                  value={wfName}
                  onChange={(e) => setWfName(e.target.value)}
                  placeholder="e.g. Monthly Portfolio Scout"
                  className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="wf-kind" className="block text-xs font-medium text-[#CBD5E1]">
                  Output Deliverable
                </label>
                <select
                  id="wf-kind"
                  value={wfKind}
                  onChange={(e) => setWfKind(e.target.value as AgentDeliverableKind)}
                  className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9]"
                >
                  {(Object.keys(DELIVERABLE_META) as AgentDeliverableKind[]).map((k) => (
                    <option key={k} value={k}>
                      {DELIVERABLE_META[k].label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="wf-cadence" className="block text-xs font-medium text-[#CBD5E1]">
                  Recurrence Cadence
                </label>
                <select
                  id="wf-cadence"
                  value={wfCadence}
                  onChange={(e) => setWfCadence(e.target.value as AgentWorkflowCadence)}
                  className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9]"
                >
                  <option value="manual">On Demand</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="wf-desc" className="block text-xs font-medium text-[#CBD5E1]">
                Workflow Mission & Agent Instructions
              </label>
              <textarea
                id="wf-desc"
                rows={3}
                value={wfDescription}
                onChange={(e) => setWfDescription(e.target.value)}
                placeholder="Describe what Argon should search online, extract, analyze against your experience, and output..."
                className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-sm text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="wf-urls" className="block text-xs font-medium text-[#CBD5E1]">
                  Given Data Source URLs (optional, comma-separated)
                </label>
                <input
                  id="wf-urls"
                  type="text"
                  value={wfUrls}
                  onChange={(e) => setWfUrls(e.target.value)}
                  placeholder="https://devpost.com/hackathons, https://..."
                  className="mt-1.5 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#EF4444] focus:outline-none"
                />
              </div>

              <div className="flex items-end pb-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#CBD5E1]">
                  <input
                    type="checkbox"
                    checked={wfAskBeforeRun}
                    onChange={(e) => setWfAskBeforeRun(e.target.checked)}
                    className="h-4 w-4 rounded border-[#334155] bg-[#0D121C] accent-[#EF4444]"
                  />
                  Ask clarifying questions from experience & memory before finalizing
                </label>
              </div>
            </div>

            {/* Custom Step Pipeline Editor */}
            <div className="rounded-xl border border-[#2A2029] bg-[#0D121C] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#F1F5F9]">
                  Workflow Execution Steps ({wfSteps.length})
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setWfSteps((prev) => [
                      ...prev,
                      {
                        type: 'web_search',
                        title: 'New Agent Step',
                        instruction: 'Describe what this step executes.',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[#33262F] bg-[#161D2C] px-2.5 py-1 text-xs font-medium text-[#F87171] hover:bg-[#1C2538]"
                >
                  <Plus className="h-3 w-3" />
                  Add Step
                </button>
              </div>

              <div className="space-y-2.5">
                {wfSteps.map((step, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 gap-2 rounded-lg border border-[#2A2029] bg-[#111622] p-3 sm:grid-cols-12"
                  >
                    <select
                      aria-label={`Step ${idx + 1} type`}
                      value={step.type}
                      onChange={(e) => {
                        const next = [...wfSteps];
                        next[idx] = { ...next[idx], type: e.target.value as AgentStepType };
                        setWfSteps(next);
                      }}
                      className="rounded-md border border-[#33262F] bg-[#0D121C] px-2 py-1.5 text-xs text-[#E2E8F0] sm:col-span-4"
                    >
                      {(Object.keys(STEP_TYPE_LABELS) as AgentStepType[]).map((st) => (
                        <option key={st} value={st}>
                          {STEP_TYPE_LABELS[st]}
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      value={step.title}
                      onChange={(e) => {
                        const next = [...wfSteps];
                        next[idx] = { ...next[idx], title: e.target.value };
                        setWfSteps(next);
                      }}
                      placeholder="Step label"
                      className="rounded-md border border-[#33262F] bg-[#0D121C] px-2.5 py-1.5 text-xs text-[#F1F5F9] sm:col-span-3"
                    />

                    <input
                      type="text"
                      value={step.instruction}
                      onChange={(e) => {
                        const next = [...wfSteps];
                        next[idx] = { ...next[idx], instruction: e.target.value };
                        setWfSteps(next);
                      }}
                      placeholder="Step instruction"
                      className="rounded-md border border-[#33262F] bg-[#0D121C] px-2.5 py-1.5 text-xs text-[#CBD5E1] sm:col-span-4"
                    />

                    <div className="flex items-center justify-end sm:col-span-1">
                      {wfSteps.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setWfSteps((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Remove step ${idx + 1}`}
                          className="rounded p-1 text-[#94A3B8] hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {state.connectors.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#CBD5E1]">Auto-dispatch output to connected apps:</span>
                {state.connectors.map((c) => {
                  const selected = wfConnectorIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setWfConnectorIds((prev) =>
                          selected ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                        )
                      }
                      className={`rounded-md border px-2.5 py-1 text-xs ${
                        selected
                          ? 'border-[#EF4444] bg-[#3A1D24] text-[#F87171]'
                          : 'border-[#33262F] bg-[#0D121C] text-[#94A3B8]'
                      }`}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={savingWorkflow || !wfName.trim() || !wfDescription.trim()}
                className="rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50"
              >
                {savingWorkflow ? 'Saving Workflow...' : 'Save Agentic Workflow'}
              </button>
              <button
                type="button"
                onClick={() => setTab('studio')}
                className="rounded-lg border border-[#33262F] bg-[#161D2C] px-3.5 py-2 text-xs text-[#CBD5E1]"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {/* SUB-TAB 3: CONNECTED APPS (CODEX / CHATGPT / SHEETS / WEBHOOKS) */}
      {tab === 'connectors' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section
            aria-label="Connect External Apps"
            className="rounded-xl border border-[#2A2029] bg-[#111622] p-6 lg:col-span-6"
          >
            <div className="flex items-center gap-2 border-b border-[#2A2029] pb-4">
              <Webhook className="h-4 w-4 text-[#F87171]" />
              <div>
                <h3 className="text-base font-semibold text-[#F1F5F9]">
                  Connect External Apps & Bridges
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Wire Codex CLI, ChatGPT webhooks, Google Apps Script, Slack, or automation pipelines to receive finished Argon outputs.
                </p>
              </div>
            </div>

            <form onSubmit={handleCreateConnector} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="conn-name" className="block text-xs font-medium text-[#CBD5E1]">
                    Connector Name
                  </label>
                  <input
                    id="conn-name"
                    type="text"
                    value={connName}
                    onChange={(e) => setConnName(e.target.value)}
                    placeholder="e.g. Codex Local Daemon"
                    className="mt-1 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B]"
                  />
                </div>
                <div>
                  <label htmlFor="conn-kind" className="block text-xs font-medium text-[#CBD5E1]">
                    App Integration Type
                  </label>
                  <select
                    id="conn-kind"
                    value={connKind}
                    onChange={(e) => setConnKind(e.target.value as AppConnectorKind)}
                    className="mt-1 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-xs text-[#F1F5F9]"
                  >
                    {(Object.keys(CONNECTOR_LABELS) as AppConnectorKind[]).map((ck) => (
                      <option key={ck} value={ck}>
                        {CONNECTOR_LABELS[ck]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="conn-url" className="block text-xs font-medium text-[#CBD5E1]">
                  Webhook / Bridge Endpoint URL
                </label>
                <input
                  id="conn-url"
                  type="url"
                  value={connUrl}
                  onChange={(e) => setConnUrl(e.target.value)}
                  placeholder="https://hooks.example.com/argon or http://localhost:4100/codex"
                  className="mt-1 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="conn-hname" className="block text-xs font-medium text-[#94A3B8]">
                    Auth Header Name (optional)
                  </label>
                  <input
                    id="conn-hname"
                    type="text"
                    value={connHeaderName}
                    onChange={(e) => setConnHeaderName(e.target.value)}
                    placeholder="Authorization"
                    className="mt-1 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B]"
                  />
                </div>
                <div>
                  <label htmlFor="conn-hval" className="block text-xs font-medium text-[#94A3B8]">
                    Header Value (optional)
                  </label>
                  <input
                    id="conn-hval"
                    type="password"
                    value={connHeaderValue}
                    onChange={(e) => setConnHeaderValue(e.target.value)}
                    placeholder="Bearer ..."
                    className="mt-1 w-full rounded-lg border border-[#33262F] bg-[#0D121C] px-3 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingConn || !connName.trim() || !connUrl.trim()}
                className="rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50"
              >
                {savingConn ? 'Saving Connector...' : 'Add App Connector'}
              </button>
            </form>
          </section>

          <section
            aria-label="Configured Connectors"
            className="rounded-xl border border-[#2A2029] bg-[#111622] p-6 lg:col-span-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-[#F1F5F9]">
              Active Connectors ({state.connectors.length})
            </h3>

            {state.connectors.length === 0 ? (
              <p className="py-6 text-xs text-[#64748B]">
                No external apps wired yet. Add any webhook URL (Make, n8n, Google Sheets Apps Script, Slack, or a local Codex listener) on the left.
              </p>
            ) : (
              <ul className="space-y-3">
                {state.connectors.map((c) => (
                  <li
                    key={c.id}
                    className="rounded-lg border border-[#2A2029] bg-[#0D121C] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium text-[#F1F5F9]">{c.name}</p>
                          <span className="rounded border border-[#33262F] px-1.5 py-0.5 font-mono text-[10px] text-[#F87171]">
                            {CONNECTOR_LABELS[c.kind]}
                          </span>
                        </div>
                        <p className="mt-1 truncate font-mono text-[11px] text-[#94A3B8]">
                          {c.endpointUrl}
                        </p>
                        {c.lastStatus && (
                          <p className="mt-1 text-[11px] text-[#64748B]">
                            Last response: {c.lastStatus}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await toggleConnectorApi(c.id, !c.enabled);
                            onStateUpdate(res.state);
                          }}
                          className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                            c.enabled
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                              : 'border-[#33262F] bg-[#161D2C] text-[#94A3B8]'
                          }`}
                        >
                          {c.enabled ? 'Enabled' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          disabled={testingConnId === c.id}
                          onClick={() => handleTestConnector(c.id)}
                          className="rounded-md border border-[#33262F] bg-[#161D2C] px-2.5 py-1 text-[11px] font-medium text-[#E2E8F0] hover:bg-[#1C2538] disabled:opacity-50"
                        >
                          {testingConnId === c.id ? 'Pinging...' : 'Test Ping'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await deleteConnectorApi(c.id);
                            onStateUpdate(res.state);
                          }}
                          aria-label={`Delete connector ${c.name}`}
                          className="rounded-md p-1 text-[#94A3B8] hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/* Inbound API Hook for Codex / Desktop Scripts */}
            <div className="border-t border-[#2A2029] pt-4">
              <p className="text-xs font-medium text-[#CBD5E1]">
                Trigger Argon from Codex or Terminal Scripts
              </p>
              <pre className="mt-2 overflow-x-auto rounded-lg border border-[#2A2029] bg-[#090C12] p-3 font-mono text-[11px] text-[#94A3B8]">
{`curl -X POST ${typeof window !== 'undefined' ? window.location.origin : ''}/api/agents/run \\
  -H "Content-Type: application/json" \\
  -d '{"deliverableKind":"spreadsheet","prompt":"Weekly recap from sources"}'`}
              </pre>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
