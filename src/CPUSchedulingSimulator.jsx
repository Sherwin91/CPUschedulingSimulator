import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar,
} from "recharts";
import {
  Play, Pause, RotateCcw, StepForward, Plus, Trash2, Download, Printer,
  Trophy, Info, Gauge, Cpu as CpuIcon, CheckCircle2, AlertCircle, ChevronRight,
  ListOrdered, Activity, Sparkles,
} from "lucide-react";

/* =========================================================================
   SCHEDULING ENGINE
   ========================================================================= */

const ALGO_META = {
  fcfs: { label: "FCFS", full: "First Come First Serve", color: "var(--c-fcfs)" },
  sjf: { label: "SJF", full: "Shortest Job First", color: "var(--c-sjf)" },
  rr: { label: "Round Robin", full: "Round Robin", color: "var(--c-rr)" },
  priority: { label: "Priority", full: "Priority Scheduling", color: "var(--c-priority)" },
};

function idNum(id) {
  const m = String(id).match(/\d+/);
  return m ? parseInt(m[0], 10) : 0;
}

function avg(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function runSimulation(processesInput, algo, cfg) {
  const processes = processesInput.map((p) => ({ ...p, remaining: p.bt, started: false }));
  const arrivalOrder = [...processes].sort((a, b) => a.at - b.at || idNum(a.id) - idNum(b.id));
  const n = processes.length;

  let t = 0;
  let completed = 0;
  let current = null;
  let quantumUsed = 0;
  let lastPid = null;
  let contextSwitches = 0;
  let idleTime = 0;

  const readyQueue = [];
  const arrivedSet = new Set();
  const gantt = [];
  const timeline = [];
  const frames = [];
  const completedOrder = [];

  const isPreemptive =
    algo === "rr" || (algo === "sjf" && cfg.sjfPreemptive) || (algo === "priority" && cfg.priorityPreemptive);

  function log(tt, event, pid, note) {
    timeline.push({ t: tt, event, pid, note: note || "" });
  }

  function admitArrivals(tt) {
    arrivalOrder.forEach((p0) => {
      const p = processes.find((x) => x.id === p0.id);
      if (p.at === tt && !arrivedSet.has(p.id)) {
        arrivedSet.add(p.id);
        readyQueue.push(p);
        log(tt, "ARRIVAL", p.id, `${p.id} arrived in the Ready Queue`);
      }
    });
  }

  function pickCandidateIdx() {
    if (readyQueue.length === 0) return -1;
    if (algo === "fcfs" || algo === "rr") return 0;
    if (algo === "sjf") {
      let best = 0;
      for (let i = 1; i < readyQueue.length; i++) {
        const a = readyQueue[i], b = readyQueue[best];
        if (
          a.remaining < b.remaining ||
          (a.remaining === b.remaining && a.at < b.at) ||
          (a.remaining === b.remaining && a.at === b.at && idNum(a.id) < idNum(b.id))
        ) best = i;
      }
      return best;
    }
    if (algo === "priority") {
      let best = 0;
      const better = (a, b) => (cfg.priorityHigherWins ? a.priority > b.priority : a.priority < b.priority);
      for (let i = 1; i < readyQueue.length; i++) {
        const a = readyQueue[i], b = readyQueue[best];
        if (
          better(a, b) ||
          (a.priority === b.priority && a.at < b.at) ||
          (a.priority === b.priority && a.at === b.at && idNum(a.id) < idNum(b.id))
        ) best = i;
      }
      return best;
    }
    return 0;
  }

  const maxIter = 200000;
  let iter = 0;

  while (completed < n && iter < maxIter) {
    iter++;
    admitArrivals(t);

    if (current && isPreemptive && algo !== "rr") {
      const bi = pickCandidateIdx();
      if (bi !== -1) {
        const cand = readyQueue[bi];
        const shouldPreempt =
          algo === "sjf"
            ? cand.remaining < current.remaining
            : cfg.priorityHigherWins
            ? cand.priority > current.priority
            : cand.priority < current.priority;
        if (shouldPreempt) {
          readyQueue.push(current);
          log(t, "PREEMPTED", current.id, `${current.id} preempted — ${cand.id} has priority`);
          current = null;
        }
      }
    }

    if (!current) {
      const idx = pickCandidateIdx();
      if (idx === -1) {
        frames.push({
          t, cpu: null, ready: [], completed: completedOrder.slice(), idle: true,
        });
        log(t, "IDLE", null, "CPU idle — no process ready");
        idleTime++;
        t++;
        continue;
      }
      current = readyQueue.splice(idx, 1)[0];
      quantumUsed = 0;
      if (!current.started) {
        current.started = true;
        current.rt = t - current.at;
      }
      log(t, "RUNNING", current.id, `${current.id} dispatched to CPU`);
      if (lastPid !== current.id) contextSwitches++;
    }

    frames.push({
      t,
      cpu: { id: current.id, remaining: current.remaining, bt: current.bt },
      ready: readyQueue.map((p) => ({ id: p.id, remaining: p.remaining, bt: p.bt, priority: p.priority })),
      completed: completedOrder.slice(),
      idle: false,
    });

    const segStart = t;
    current.remaining -= 1;
    t += 1;
    quantumUsed += 1;
    lastPid = current.id;

    const lastSeg = gantt[gantt.length - 1];
    if (lastSeg && lastSeg.id === current.id && lastSeg.end === segStart) {
      lastSeg.end = t;
    } else {
      gantt.push({ id: current.id, start: segStart, end: t });
    }

    if (current.remaining === 0) {
      current.ct = t;
      current.tat = current.ct - current.at;
      current.wt = current.tat - current.bt;
      log(t, "COMPLETED", current.id, `${current.id} completed execution`);
      completed++;
      completedOrder.push(current.id);
      current = null;
      continue;
    }

    if (algo === "rr" && quantumUsed >= cfg.quantum) {
      admitArrivals(t);
      readyQueue.push(current);
      log(t, "PREEMPTED", current.id, `${current.id} used its full time quantum (${cfg.quantum}), returned to Ready Queue`);
      current = null;
    }
  }

  frames.push({ t, cpu: null, ready: [], completed: completedOrder.slice(), idle: true, final: true });

  const totalTime = t;
  const perProcess = processes.map((p) => ({
    id: p.id, at: p.at, bt: p.bt, priority: p.priority,
    ct: p.ct, tat: p.tat, wt: p.wt, rt: p.rt,
  }));
  const avgWT = avg(perProcess.map((p) => p.wt));
  const avgTAT = avg(perProcess.map((p) => p.tat));
  const avgRT = avg(perProcess.map((p) => p.rt));
  const busyTime = totalTime - idleTime;
  const cpuUtil = totalTime > 0 ? (busyTime / totalTime) * 100 : 0;
  const throughput = totalTime > 0 ? n / totalTime : 0;

  return {
    gantt, timeline, frames, perProcess,
    metrics: { avgWT, avgTAT, avgRT, throughput, cpuUtil, contextSwitches, totalTime },
  };
}

function explainSelection(algo, cfg, frame, prevFrame) {
  if (!frame || !frame.cpu) return null;
  const id = frame.cpu.id;
  if (algo === "fcfs") {
    return `${id} was selected because, among the processes currently in the Ready Queue, it arrived first. FCFS always runs processes strictly in arrival order.`;
  }
  if (algo === "sjf") {
    return `${id} was selected because its remaining burst time (${frame.cpu.remaining}) is the shortest among all ready processes. SJF always picks the process needing the least CPU time.`;
  }
  if (algo === "rr") {
    return `${id} was selected because it was next at the front of the circular Ready Queue. It will run for up to the time quantum before being preempted if unfinished.`;
  }
  if (algo === "priority") {
    const dir = cfg.priorityHigherWins ? "highest" : "lowest";
    return `${id} was selected because it has the ${dir} priority value among ready processes, and by the selected convention that means it runs first.`;
  }
  return null;
}

/* =========================================================================
   STYLE TOKENS
   ========================================================================= */

const GlobalStyle = () => (
  <style>{`
    @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500;600;700&display=swap');

    .css-root {
      --bg-deep: #0A1120;
      --bg-panel: #111A2C;
      --bg-panel-alt: #16233A;
      --bg-chip: #1C2A44;
      --border: #223052;
      --border-soft: #1A2740;
      --text-1: #EAF0FB;
      --text-2: #9FB0CE;
      --text-3: #6E7FA0;
      --c-cpu: #F2A93B;
      --c-ready: #5AA9E6;
      --c-completed: #33C7A0;
      --c-idle: #56617A;
      --c-danger: #F0637A;
      --c-fcfs: #5AA9E6;
      --c-sjf: #33C7A0;
      --c-rr: #F2A93B;
      --c-priority: #B98BF0;
      font-family: 'Inter', ui-sans-serif, system-ui, sans-serif;
      background: var(--bg-deep);
      color: var(--text-1);
      min-height: 100%;
    }
    .css-root .font-display { font-family: 'Space Grotesk', 'Inter', sans-serif; }
    .css-root .font-mono { font-family: 'JetBrains Mono', ui-monospace, monospace; }

    .css-root .bp-grid {
      background-image:
        linear-gradient(var(--border-soft) 1px, transparent 1px),
        linear-gradient(90deg, var(--border-soft) 1px, transparent 1px);
      background-size: 28px 28px;
      background-position: -1px -1px;
    }

    .css-root .panel {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      border-radius: 14px;
    }
    .css-root .panel-alt { background: var(--bg-panel-alt); border: 1px solid var(--border); border-radius: 10px; }
    .css-root .chip { background: var(--bg-chip); border: 1px solid var(--border); border-radius: 8px; }

    .css-root .btn {
      display:inline-flex; align-items:center; gap:6px;
      border-radius: 9px; font-weight:600; font-size:13px;
      padding:8px 14px; border:1px solid var(--border);
      background: var(--bg-panel-alt); color: var(--text-1);
      cursor:pointer; transition: all .15s ease;
    }
    .css-root .btn:hover { border-color:#3A4B75; background:#1C2C4A; }
    .css-root .btn:disabled { opacity:.4; cursor:not-allowed; }
    .css-root .btn-primary { background: linear-gradient(180deg,#F2A93B,#DE8F1D); color:#241505; border-color:#DE8F1D; }
    .css-root .btn-primary:hover { filter:brightness(1.08); }
    .css-root .btn-accent { background: linear-gradient(180deg,#5AA9E6,#3D82BE); color:#071624; border-color:#3D82BE; }
    .css-root .btn-ghost { background:transparent; }

    .css-root .toggle-chip {
      border:1px solid var(--border); border-radius:10px; padding:10px 14px;
      cursor:pointer; transition: all .15s ease; background: var(--bg-panel-alt);
    }
    .css-root .toggle-chip.active { border-color: var(--chip-color, var(--c-cpu)); background: color-mix(in srgb, var(--chip-color, var(--c-cpu)) 14%, var(--bg-panel-alt)); }

    .css-root input[type="number"], .css-root input[type="text"] {
      background: var(--bg-deep); border:1px solid var(--border); border-radius:7px;
      color: var(--text-1); padding:6px 8px; font-family:'JetBrains Mono',monospace; font-size:13px;
      width: 100%;
    }
    .css-root input:focus, .css-root button:focus-visible { outline: 2px solid #5AA9E6; outline-offset:1px; }
    .css-root input[type="radio"], .css-root input[type="checkbox"] { accent-color: var(--c-cpu); }

    .css-root table { border-collapse: collapse; width:100%; }
    .css-root th { text-align:left; font-size:11px; letter-spacing:.05em; text-transform:uppercase; color:var(--text-3); padding:8px 10px; border-bottom:1px solid var(--border); }
    .css-root td { padding:8px 10px; border-bottom:1px solid var(--border-soft); font-family:'JetBrains Mono',monospace; font-size:13px; }

    @keyframes slideInChip { from{opacity:0; transform:translateX(-16px) scale(.85);} to{opacity:1; transform:translateX(0) scale(1);} }
    @keyframes popIn { from{opacity:0; transform:scale(.6);} to{opacity:1; transform:scale(1);} }
    @keyframes pulseCore {
      0%,100% { box-shadow: 0 0 0 0 rgba(242,169,59,0.35), inset 0 0 30px rgba(242,169,59,0.15); }
      50% { box-shadow: 0 0 0 18px rgba(242,169,59,0), inset 0 0 46px rgba(242,169,59,0.3); }
    }
    @keyframes spinSlow { from{ transform: rotate(0deg);} to { transform: rotate(360deg);} }
    @keyframes dashMove { to { stroke-dashoffset: -40; } }

    .css-root .queue-chip { animation: slideInChip .35s ease; }
    .css-root .core-active { animation: pulseCore 1.6s ease-in-out infinite; }
    .css-root .core-ring { animation: spinSlow 6s linear infinite; }
    .css-root .flow-dash { stroke-dasharray: 6 6; animation: dashMove 1s linear infinite; }

    .css-root .state-NEW { color: var(--text-3); background: rgba(110,127,160,0.12); border-color: rgba(110,127,160,0.35); }
    .css-root .state-READY { color: var(--c-ready); background: rgba(90,169,230,0.12); border-color: rgba(90,169,230,0.4); }
    .css-root .state-RUNNING { color: var(--c-cpu); background: rgba(242,169,59,0.14); border-color: rgba(242,169,59,0.5); }
    .css-root .state-COMPLETED { color: var(--c-completed); background: rgba(51,199,160,0.12); border-color: rgba(51,199,160,0.4); }
    .css-root .state-badge { font-size:10px; font-weight:700; letter-spacing:.04em; padding:2px 7px; border-radius:999px; border:1px solid; text-transform:uppercase; }

    .css-root .scrollbar-thin::-webkit-scrollbar { height:8px; width:8px; }
    .css-root .scrollbar-thin::-webkit-scrollbar-thumb { background:#28395C; border-radius:8px; }
    .css-root .scrollbar-thin::-webkit-scrollbar-track { background:transparent; }
  `}</style>
);

/* =========================================================================
   SMALL UI PRIMITIVES
   ========================================================================= */

function MetricCard({ label, value, sub, color }) {
  return (
    <div className="panel-alt" style={{ padding: "14px 16px", minWidth: 140 }}>
      <div style={{ fontSize: 11, color: "var(--text-3)", textTransform: "uppercase", letterSpacing: ".06em", fontWeight: 600 }}>{label}</div>
      <div className="font-mono" style={{ fontSize: 24, fontWeight: 700, color: color || "var(--text-1)", marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function SectionTitle({ icon: Icon, children, right }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {Icon && <Icon size={17} style={{ color: "var(--c-cpu)" }} />}
        <h2 className="font-display" style={{ fontSize: 15, fontWeight: 700, letterSpacing: ".02em", textTransform: "uppercase", color: "var(--text-1)" }}>{children}</h2>
      </div>
      {right}
    </div>
  );
}

function StateBadge({ state }) {
  return <span className={`state-badge state-${state}`}>{state}</span>;
}

/* =========================================================================
   MAIN APP
   ========================================================================= */

const ALGO_KEYS = ["fcfs", "sjf", "rr", "priority"];

function defaultProcesses() {
  return [
    { id: "P1", at: 0, bt: 5, priority: 2 },
    { id: "P2", at: 1, bt: 3, priority: 1 },
    { id: "P3", at: 2, bt: 1, priority: 3 },
  ];
}

export default function CPUSchedulingSimulator() {
  const [selected, setSelected] = useState({ fcfs: false, sjf: false, rr: true, priority: false });
  const [quantum, setQuantum] = useState(2);
  const [sjfPreemptive, setSjfPreemptive] = useState(false);
  const [priorityHigherWins, setPriorityHigherWins] = useState(false);
  const [priorityPreemptive, setPriorityPreemptive] = useState(false);

  const [processes, setProcesses] = useState(defaultProcesses());
  const idCounter = useRef(4);

  const [results, setResults] = useState(null); // { [algo]: simResult }
  const [activeAlgo, setActiveAlgo] = useState(null);
  const [speed, setSpeed] = useState(1);
  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timerRef = useRef(null);
  const [logAuto, setLogAuto] = useState(true);
  const logEndRef = useRef(null);

  const selectedAlgos = ALGO_KEYS.filter((k) => selected[k]);
  const ranAlgos = results ? ALGO_KEYS.filter((k) => results[k]) : [];

  /* ---------- validation ---------- */
  const errors = useMemo(() => {
    const errs = [];
    if (processes.length === 0) errs.push("Add at least one process.");
    processes.forEach((p) => {
      if (p.at < 0 || p.at === "" || isNaN(p.at)) errs.push(`${p.id}: Arrival Time must be ≥ 0.`);
      if (p.bt <= 0 || p.bt === "" || isNaN(p.bt)) errs.push(`${p.id}: Burst Time must be > 0.`);
      if (selected.priority && (p.priority === "" || isNaN(p.priority))) errs.push(`${p.id}: Priority is required.`);
    });
    if (selectedAlgos.length === 0) errs.push("Select at least one algorithm.");
    if (selected.rr && (!quantum || quantum < 1)) errs.push("Round Robin time quantum must be ≥ 1.");
    return errs;
  }, [processes, selected, selectedAlgos.length, quantum]);

  const canRun = errors.length === 0;

  /* ---------- process table ops ---------- */
  function addProcess() {
    const n = idCounter.current++;
    setProcesses((prev) => [...prev, { id: `P${n}`, at: 0, bt: 1, priority: prev.length + 1 }]);
  }
  function removeProcess(id) {
    setProcesses((prev) => prev.filter((p) => p.id !== id));
  }
  function updateProcess(id, field, value) {
    setProcesses((prev) => prev.map((p) => (p.id === id ? { ...p, [field]: value === "" ? "" : Number(value) } : p)));
  }
  function loadExample() {
    setProcesses([
      { id: "P1", at: 0, bt: 5, priority: 2 },
      { id: "P2", at: 0, bt: 3, priority: 1 },
      { id: "P3", at: 0, bt: 1, priority: 3 },
      { id: "P4", at: 0, bt: 2, priority: 4 },
      { id: "P5", at: 0, bt: 4, priority: 2 },
    ]);
    idCounter.current = 6;
    setQuantum(2);
    setSelected((s) => ({ ...s, rr: true }));
  }

  /* ---------- run simulation ---------- */
  function startSimulation() {
    if (!canRun) return;
    const cfg = { quantum: Number(quantum), sjfPreemptive, priorityHigherWins, priorityPreemptive };
    const cleanProcs = processes.map((p) => ({ id: p.id, at: Number(p.at), bt: Number(p.bt), priority: Number(p.priority) || 0 }));
    const out = {};
    selectedAlgos.forEach((algo) => {
      out[algo] = runSimulation(cleanProcs, algo, cfg);
    });
    setResults(out);
    setActiveAlgo(selectedAlgos[0]);
    setFrameIdx(0);
    setPlaying(false);
  }

  function resetAll() {
    setResults(null);
    setActiveAlgo(null);
    setFrameIdx(0);
    setPlaying(false);
    if (timerRef.current) clearInterval(timerRef.current);
  }

  const activeResult = results && activeAlgo ? results[activeAlgo] : null;
  const frames = activeResult ? activeResult.frames : [];
  const frame = frames[Math.min(frameIdx, frames.length - 1)] || null;
  const prevFrame = frames[Math.min(frameIdx - 1, frames.length - 1)] || null;
  const isDone = activeResult && frameIdx >= frames.length - 1;

  /* ---------- playback timer ---------- */
  useEffect(() => {
    if (!playing || !activeResult) return;
    const delay = Math.max(60, 700 / speed);
    timerRef.current = setInterval(() => {
      setFrameIdx((idx) => {
        if (idx >= frames.length - 1) {
          setPlaying(false);
          return idx;
        }
        return idx + 1;
      });
    }, delay);
    return () => clearInterval(timerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, activeResult, frames.length]);

  useEffect(() => {
    if (logAuto && logEndRef.current) {
      logEndRef.current.scrollTop = logEndRef.current.scrollHeight;
    }
  }, [frameIdx, logAuto]);

  function switchActiveAlgo(algo) {
    if (!results || !results[algo]) return;
    setActiveAlgo(algo);
    setFrameIdx(0);
    setPlaying(false);
  }

  /* ---------- process states this frame ---------- */
  const processStates = useMemo(() => {
    if (!frame) return {};
    const map = {};
    processes.forEach((p) => {
      if (frame.completed.includes(p.id)) map[p.id] = "COMPLETED";
      else if (frame.cpu && frame.cpu.id === p.id) map[p.id] = "RUNNING";
      else if (frame.ready.some((r) => r.id === p.id)) map[p.id] = "READY";
      else if (Number(p.at) > frame.t) map[p.id] = "NEW";
      else map[p.id] = "READY";
    });
    return map;
  }, [frame, processes]);

  const visibleTimeline = activeResult ? activeResult.timeline.filter((e) => e.t <= (frame ? frame.t : 0)) : [];

  /* ---------- export ---------- */
  function exportCSV() {
    if (!results) return;
    let csv = "";
    ranAlgos.forEach((algo) => {
      const r = results[algo];
      csv += `Algorithm,${ALGO_META[algo].full}\n`;
      csv += "Process,Arrival,Burst,Priority,Completion,Turnaround,Waiting,Response\n";
      r.perProcess.forEach((p) => {
        csv += `${p.id},${p.at},${p.bt},${p.priority},${p.ct},${p.tat},${p.wt},${p.rt}\n`;
      });
      csv += `Average,,,,,${r.metrics.avgTAT.toFixed(2)},${r.metrics.avgWT.toFixed(2)},${r.metrics.avgRT.toFixed(2)}\n`;
      csv += `CPU Utilization,${r.metrics.cpuUtil.toFixed(1)}%\n`;
      csv += `Context Switches,${r.metrics.contextSwitches}\n\n`;
    });
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cpu_scheduling_results.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function printReport() {
    window.print();
  }

  /* ---------- comparison winners ---------- */
  const winners = useMemo(() => {
    if (!results || ranAlgos.length < 2) return null;
    function bestOf(getVal, wantMin) {
      let bestA = ranAlgos[0];
      ranAlgos.forEach((a) => {
        const v = getVal(results[a].metrics);
        const cur = getVal(results[bestA].metrics);
        if (wantMin ? v < cur : v > cur) bestA = a;
      });
      return bestA;
    }
    return {
      wt: bestOf((m) => m.avgWT, true),
      tat: bestOf((m) => m.avgTAT, true),
      rt: bestOf((m) => m.avgRT, true),
      cpu: bestOf((m) => m.cpuUtil, false),
      cs: bestOf((m) => m.contextSwitches, true),
    };
  }, [results, ranAlgos]);

  const barData = useMemo(() => {
    if (!results) return [];
    return ranAlgos.map((a) => ({
      name: ALGO_META[a].label,
      "Avg Waiting": Number(results[a].metrics.avgWT.toFixed(2)),
      "Avg Turnaround": Number(results[a].metrics.avgTAT.toFixed(2)),
      "Avg Response": Number(results[a].metrics.avgRT.toFixed(2)),
    }));
  }, [results, ranAlgos]);

  const radarData = useMemo(() => {
    if (!results || ranAlgos.length < 2) return [];
    const metrics = [
      { key: "avgWT", label: "Waiting Time", higherBetter: false },
      { key: "avgTAT", label: "Turnaround", higherBetter: false },
      { key: "avgRT", label: "Response", higherBetter: false },
      { key: "cpuUtil", label: "CPU Util", higherBetter: true },
      { key: "contextSwitches", label: "Low Switching", higherBetter: false, srcKey: "contextSwitches" },
    ];
    return metrics.map((m) => {
      const vals = ranAlgos.map((a) => results[a].metrics[m.key]);
      const max = Math.max(...vals, 0.0001);
      const positiveVals = vals.filter((v) => v > 0);
      const min = positiveVals.length ? Math.min(...positiveVals) : max;
      const row = { metric: m.label };
      ranAlgos.forEach((a) => {
        const v = results[a].metrics[m.key];
        let score;
        if (m.higherBetter) {
          score = (v / max) * 100;
        } else if (v <= 0) {
          score = 100;
        } else {
          score = Math.min(100, (min / v) * 100);
        }
        row[ALGO_META[a].label] = Math.round(score);
      });
      return row;
    });
  }, [results, ranAlgos]);

  const totalSpan = activeResult ? Math.max(activeResult.metrics.totalTime, 1) : 1;
  const curT = frame ? frame.t : 0;

  return (
    <div className="css-root" style={{ minHeight: "100vh" }}>
      <GlobalStyle />
      <div className="bp-grid" style={{ minHeight: "100vh", padding: "22px 22px 60px" }}>
        <div style={{ maxWidth: 1180, margin: "0 auto" }}>

          {/* ================= HEADER ================= */}
          <div className="panel" style={{ padding: "20px 24px", marginBottom: 18, position: "relative", overflow: "hidden" }}>
            <div style={{ position: "absolute", right: -40, top: -40, width: 160, height: 160, borderRadius: "50%", background: "radial-gradient(circle, rgba(242,169,59,0.14), transparent 70%)" }} />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 16 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ width: 34, height: 34, borderRadius: 8, border: "1.5px solid var(--c-cpu)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <CpuIcon size={18} style={{ color: "var(--c-cpu)" }} />
                  </div>
                  <h1 className="font-display" style={{ fontSize: 24, fontWeight: 700, letterSpacing: ".01em" }}>CPU Scheduling Simulator</h1>
                </div>
                <p style={{ color: "var(--text-2)", fontSize: 13, marginTop: 6, marginLeft: 44 }}>
                  Interactive Operating System Process Scheduling &amp; Performance Analysis
                </p>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <div className="panel-alt" style={{ padding: "8px 14px", fontSize: 12 }}>
                  <span style={{ color: "var(--text-3)" }}>Status&nbsp;</span>
                  <span className="font-mono" style={{ color: results ? (playing ? "var(--c-cpu)" : isDone ? "var(--c-completed)" : "var(--c-ready)") : "var(--text-3)", fontWeight: 700 }}>
                    {!results ? "IDLE" : playing ? "RUNNING" : isDone ? "COMPLETED" : "PAUSED"}
                  </span>
                </div>
                <div className="panel-alt" style={{ padding: "8px 14px", fontSize: 12 }}>
                  <span style={{ color: "var(--text-3)" }}>Processes&nbsp;</span>
                  <span className="font-mono" style={{ fontWeight: 700 }}>{processes.length}</span>
                </div>
                <div className="panel-alt" style={{ padding: "8px 14px", fontSize: 12 }}>
                  <span style={{ color: "var(--text-3)" }}>Algorithm&nbsp;</span>
                  <span className="font-mono" style={{ fontWeight: 700, color: activeAlgo ? ALGO_META[activeAlgo].color : "var(--text-1)" }}>
                    {activeAlgo ? ALGO_META[activeAlgo].label : selectedAlgos.map((a) => ALGO_META[a].label).join(", ") || "—"}
                  </span>
                </div>
                <div className="panel-alt" style={{ padding: "8px 14px", fontSize: 12 }}>
                  <span style={{ color: "var(--text-3)" }}>Sim Time&nbsp;</span>
                  <span className="font-mono" style={{ fontWeight: 700 }}>{String(curT).padStart(2, "0")}</span>
                </div>
              </div>
            </div>
          </div>

          {/* ================= ALGORITHM SELECTION ================= */}
          <div className="panel" style={{ padding: 20, marginBottom: 18 }}>
            <SectionTitle icon={ListOrdered}>Algorithm Selection</SectionTitle>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10, marginBottom: selectedAlgos.length ? 18 : 0 }}>
              {ALGO_KEYS.map((k) => (
                <div
                  key={k}
                  className={`toggle-chip ${selected[k] ? "active" : ""}`}
                  style={{ "--chip-color": ALGO_META[k].color }}
                  onClick={() => setSelected((s) => ({ ...s, [k]: !s[k] }))}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div style={{
                      width: 18, height: 18, borderRadius: 5, border: `1.5px solid ${selected[k] ? ALGO_META[k].color : "var(--border)"}`,
                      background: selected[k] ? ALGO_META[k].color : "transparent",
                      display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                    }}>
                      {selected[k] && <CheckCircle2 size={13} style={{ color: "#0A1120" }} />}
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13.5 }}>{ALGO_META[k].label}</div>
                      <div style={{ fontSize: 11, color: "var(--text-3)" }}>{ALGO_META[k].full}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Config panels */}
            {selectedAlgos.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 12 }}>
                {selected.fcfs && (
                  <div className="panel-alt" style={{ padding: 14 }}>
                    <div className="font-mono" style={{ fontSize: 12, color: "var(--c-fcfs)", fontWeight: 700, marginBottom: 6 }}>FCFS</div>
                    <div style={{ fontSize: 12, color: "var(--text-2)", lineHeight: 1.8 }}>
                      Type: Non-Preemptive<br />Scheduling: Arrival Order<br />No additional parameters required.
                    </div>
                  </div>
                )}
                {selected.sjf && (
                  <div className="panel-alt" style={{ padding: 14 }}>
                    <div className="font-mono" style={{ fontSize: 12, color: "var(--c-sjf)", fontWeight: 700, marginBottom: 6 }}>SJF</div>
                    <div style={{ fontSize: 12, color: "var(--text-2)", marginBottom: 8 }}>Selection: Shortest Burst Time</div>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, marginBottom: 4, cursor: "pointer" }}>
                      <input type="radio" checked={!sjfPreemptive} onChange={() => setSjfPreemptive(false)} /> Non-Preemptive
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
                      <input type="radio" checked={sjfPreemptive} onChange={() => setSjfPreemptive(true)} /> Preemptive (SRTF)
                    </label>
                  </div>
                )}
                {selected.rr && (
                  <div className="panel-alt" style={{ padding: 14 }}>
                    <div className="font-mono" style={{ fontSize: 12, color: "var(--c-rr)", fontWeight: 700, marginBottom: 6 }}>Round Robin</div>
                    <div style={{ fontSize: 12, color: "var(--text-2)", marginBottom: 8 }}>Type: Preemptive · Time-sliced fairness</div>
                    <label style={{ fontSize: 12.5, color: "var(--text-2)" }}>Time Quantum</label>
                    <input type="number" min={1} value={quantum} onChange={(e) => setQuantum(e.target.value === "" ? "" : Number(e.target.value))} style={{ marginTop: 4 }} />
                  </div>
                )}
                {selected.priority && (
                  <div className="panel-alt" style={{ padding: 14 }}>
                    <div className="font-mono" style={{ fontSize: 12, color: "var(--c-priority)", fontWeight: 700, marginBottom: 6 }}>Priority Scheduling</div>
                    <div style={{ fontSize: 11.5, color: "var(--text-3)", marginBottom: 4 }}>Priority Type</div>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, marginBottom: 3, cursor: "pointer" }}>
                      <input type="radio" checked={!priorityHigherWins} onChange={() => setPriorityHigherWins(false)} /> Lower number = Higher priority
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, marginBottom: 8, cursor: "pointer" }}>
                      <input type="radio" checked={priorityHigherWins} onChange={() => setPriorityHigherWins(true)} /> Higher number = Higher priority
                    </label>
                    <div style={{ fontSize: 11.5, color: "var(--text-3)", marginBottom: 4 }}>Scheduling</div>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, marginBottom: 3, cursor: "pointer" }}>
                      <input type="radio" checked={!priorityPreemptive} onChange={() => setPriorityPreemptive(false)} /> Non-Preemptive
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
                      <input type="radio" checked={priorityPreemptive} onChange={() => setPriorityPreemptive(true)} /> Preemptive
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ================= PROCESS INPUT ================= */}
          <div className="panel" style={{ padding: 20, marginBottom: 18 }}>
            <SectionTitle
              icon={Activity}
              right={
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn" onClick={loadExample}><Sparkles size={14} /> Load Example</button>
                  <button className="btn" onClick={addProcess}><Plus size={14} /> Add Process</button>
                </div>
              }
            >
              Process Configuration
            </SectionTitle>
            <div style={{ overflowX: "auto" }} className="scrollbar-thin">
              <table>
                <thead>
                  <tr>
                    <th>Process</th><th>Arrival Time</th><th>Burst Time</th>
                    <th>Priority {selected.priority ? "" : "(optional)"}</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {processes.map((p) => (
                    <tr key={p.id}>
                      <td style={{ fontWeight: 700, color: "var(--c-cpu)" }}>{p.id}</td>
                      <td><input type="number" min={0} value={p.at} onChange={(e) => updateProcess(p.id, "at", e.target.value)} style={{ maxWidth: 80 }} /></td>
                      <td><input type="number" min={1} value={p.bt} onChange={(e) => updateProcess(p.id, "bt", e.target.value)} style={{ maxWidth: 80 }} /></td>
                      <td><input type="number" value={p.priority} onChange={(e) => updateProcess(p.id, "priority", e.target.value)} style={{ maxWidth: 80 }} /></td>
                      <td>
                        <button className="btn btn-ghost" style={{ padding: "5px 8px", color: "var(--c-danger)" }} onClick={() => removeProcess(p.id)}>
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {errors.length > 0 && (
              <div style={{ marginTop: 14, padding: "10px 14px", borderRadius: 9, background: "rgba(240,99,122,0.1)", border: "1px solid rgba(240,99,122,0.35)" }}>
                {errors.map((e, i) => (
                  <div key={i} style={{ fontSize: 12.5, color: "var(--c-danger)", display: "flex", gap: 6, alignItems: "center" }}>
                    <AlertCircle size={13} /> {e}
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
              <button className="btn btn-primary" disabled={!canRun} onClick={startSimulation} style={{ fontSize: 14, padding: "10px 20px" }}>
                <Play size={15} /> {selectedAlgos.length > 1 ? "Start & Compare Algorithms" : "Start Simulation"}
              </button>
              {results && <button className="btn" onClick={resetAll}><RotateCcw size={14} /> Reset</button>}
            </div>
          </div>

          {/* ================= LIVE SIMULATION ================= */}
          {results && frame && (
            <div className="panel" style={{ padding: 20, marginBottom: 18 }}>
              <SectionTitle
                icon={CpuIcon}
                right={
                  ranAlgos.length > 1 && (
                    <div style={{ display: "flex", gap: 6 }}>
                      {ranAlgos.map((a) => (
                        <button
                          key={a}
                          onClick={() => switchActiveAlgo(a)}
                          className="btn"
                          style={{
                            padding: "6px 12px", fontSize: 12,
                            borderColor: activeAlgo === a ? ALGO_META[a].color : "var(--border)",
                            background: activeAlgo === a ? "var(--bg-chip)" : "var(--bg-panel-alt)",
                            color: activeAlgo === a ? ALGO_META[a].color : "var(--text-2)",
                          }}
                        >
                          {ALGO_META[a].label}
                        </button>
                      ))}
                    </div>
                  )
                }
              >
                Live Simulation — {activeAlgo && ALGO_META[activeAlgo].full}
              </SectionTitle>

              {/* Playback controls */}
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 20 }}>
                <button className="btn btn-accent" onClick={() => setPlaying((p) => !p)} disabled={isDone}>
                  {playing ? <Pause size={14} /> : <Play size={14} />} {playing ? "Pause" : "Auto Run"}
                </button>
                <button className="btn" disabled={isDone} onClick={() => setFrameIdx((i) => Math.min(i + 1, frames.length - 1))}>
                  <StepForward size={14} /> Step
                </button>
                <button className="btn" onClick={() => { setFrameIdx(0); setPlaying(false); }}>
                  <RotateCcw size={14} /> Restart
                </button>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 6 }}>
                  <Gauge size={14} style={{ color: "var(--text-3)" }} />
                  {[0.5, 1, 2, 5, 10].map((s) => (
                    <button
                      key={s}
                      onClick={() => setSpeed(s)}
                      className="btn"
                      style={{ padding: "5px 9px", fontSize: 11.5, background: speed === s ? "var(--bg-chip)" : "var(--bg-panel-alt)", borderColor: speed === s ? "var(--c-cpu)" : "var(--border)" }}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
                <div className="font-mono panel-alt" style={{ padding: "6px 12px", fontSize: 13, marginLeft: "auto" }}>
                  t = {String(curT).padStart(2, "0")} / {totalSpan}
                </div>
              </div>

              {/* Ready Queue -> CPU -> Completed flow */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 18, alignItems: "center", marginBottom: 22 }}>
                {/* Ready Queue */}
                <div>
                  <div style={{ fontSize: 11, color: "var(--text-3)", fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em", marginBottom: 8 }}>Ready Queue</div>
                  <div className="panel-alt scrollbar-thin" style={{ minHeight: 92, padding: 10, display: "flex", gap: 6, alignItems: "center", overflowX: "auto" }}>
                    {frame.ready.length === 0 && <div style={{ fontSize: 12, color: "var(--text-3)", padding: "0 6px" }}>empty</div>}
                    {frame.ready.map((r, i) => {
                      const wasThereBefore = prevFrame && prevFrame.ready.some((pr) => pr.id === r.id);
                      return (
                        <React.Fragment key={r.id}>
                          <div className={`chip ${wasThereBefore ? "" : "queue-chip"}`} style={{ padding: "8px 12px", minWidth: 64, textAlign: "center", flexShrink: 0 }}>
                            <div style={{ fontWeight: 700, color: "var(--c-ready)", fontSize: 13 }}>{r.id}</div>
                            <div className="font-mono" style={{ fontSize: 10.5, color: "var(--text-3)" }}>BT:{r.remaining}</div>
                          </div>
                          {i < frame.ready.length - 1 && <ChevronRight size={14} style={{ color: "var(--text-3)", flexShrink: 0 }} />}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </div>

                {/* arrow */}
                <svg width="40" height="40" viewBox="0 0 40 40" style={{ display: "block" }}>
                  <line x1="2" y1="20" x2="34" y2="20" stroke="var(--border)" strokeWidth="2" className={frame.cpu ? "flow-dash" : ""} />
                  <polygon points="34,14 40,20 34,26" fill="var(--border)" />
                </svg>

                {/* CPU core */}
                <div>
                  <div style={{ fontSize: 11, color: "var(--text-3)", fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em", marginBottom: 8 }}>CPU Core</div>
                  <div style={{ display: "flex", justifyContent: "center" }}>
                    <div
                      className={frame.cpu ? "core-active" : ""}
                      style={{
                        width: 128, height: 128, borderRadius: "50%",
                        border: `2px solid ${frame.cpu ? "var(--c-cpu)" : "var(--border)"}`,
                        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                        background: "radial-gradient(circle, rgba(242,169,59,0.08), transparent 70%)",
                        position: "relative",
                      }}
                    >
                      <svg className="core-ring" style={{ position: "absolute", inset: -2, opacity: frame.cpu ? 0.5 : 0.15 }} viewBox="0 0 132 132">
                        <circle cx="66" cy="66" r="63" fill="none" stroke="var(--c-cpu)" strokeWidth="1.5" strokeDasharray="4 10" />
                      </svg>
                      {frame.cpu ? (
                        <>
                          <div className="font-mono" style={{ fontSize: 20, fontWeight: 700, color: "var(--c-cpu)" }}>{frame.cpu.id}</div>
                          <div style={{ fontSize: 10.5, color: "var(--text-2)", marginTop: 2 }}>RUNNING</div>
                          <div className="font-mono" style={{ fontSize: 11, color: "var(--text-3)", marginTop: 4 }}>rem: {frame.cpu.remaining}</div>
                        </>
                      ) : (
                        <div style={{ fontSize: 11.5, color: "var(--text-3)", fontWeight: 600 }}>{frame.final ? "DONE" : "IDLE"}</div>
                      )}
                    </div>
                  </div>
                  {frame.cpu && (
                    <div style={{ marginTop: 10 }}>
                      <div className="font-mono" style={{ fontSize: 11, color: "var(--text-3)", display: "flex", justifyContent: "space-between" }}>
                        <span>{frame.cpu.id}</span><span>{Math.round(((frame.cpu.bt - frame.cpu.remaining) / frame.cpu.bt) * 100)}%</span>
                      </div>
                      <div style={{ height: 7, borderRadius: 4, background: "var(--bg-deep)", overflow: "hidden", marginTop: 3 }}>
                        <div style={{ height: "100%", width: `${((frame.cpu.bt - frame.cpu.remaining) / frame.cpu.bt) * 100}%`, background: "var(--c-cpu)", transition: "width .3s ease" }} />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Completed strip */}
              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: 11, color: "var(--text-3)", fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em", marginBottom: 8 }}>Completed</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", minHeight: 30 }}>
                  {frame.completed.length === 0 && <div style={{ fontSize: 12, color: "var(--text-3)" }}>none yet</div>}
                  {frame.completed.map((id) => (
                    <div key={id} className="chip" style={{ padding: "5px 11px", fontSize: 12.5, fontWeight: 700, color: "var(--c-completed)", borderColor: "rgba(51,199,160,0.4)" }}>
                      {id} ✓
                    </div>
                  ))}
                </div>
              </div>

              {/* Process state cards */}
              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: 11, color: "var(--text-3)", fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em", marginBottom: 8 }}>Process States</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(120px,1fr))", gap: 8 }}>
                  {processes.map((p) => (
                    <div key={p.id} className="panel-alt" style={{ padding: 10 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                        <span style={{ fontWeight: 700, fontSize: 13 }}>{p.id}</span>
                        <StateBadge state={processStates[p.id] || "NEW"} />
                      </div>
                      <div className="font-mono" style={{ fontSize: 10.5, color: "var(--text-3)" }}>AT:{p.at} BT:{p.bt}{selected.priority ? ` PR:${p.priority}` : ""}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Why selected panel */}
              {frame.cpu && (
                <div className="panel-alt" style={{ padding: 14, marginBottom: 20, borderLeft: "3px solid var(--c-cpu)" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                    <Info size={15} style={{ color: "var(--c-cpu)", marginTop: 2, flexShrink: 0 }} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 3 }}>Why {frame.cpu.id}?</div>
                      <div style={{ fontSize: 12.5, color: "var(--text-2)", lineHeight: 1.5 }}>
                        {explainSelection(activeAlgo, { priorityHigherWins }, frame, prevFrame)}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Gantt chart */}
              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: 11, color: "var(--text-3)", fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em", marginBottom: 8 }}>Gantt Chart</div>
                <div className="panel-alt scrollbar-thin" style={{ padding: 14, overflowX: "auto" }}>
                  <div style={{ display: "flex", minWidth: Math.max(totalSpan * 34, 300) }}>
                    {activeResult.gantt.map((seg, i) => {
                      const segDur = seg.end - seg.start;
                      const visibleDur = Math.max(0, Math.min(segDur, curT - seg.start));
                      if (seg.start >= curT) return null;
                      const widthPct = (visibleDur / segDur) * 100;
                      const fullWidth = segDur * 34;
                      return (
                        <div key={i} style={{ width: fullWidth, position: "relative", height: 46, flexShrink: 0, borderRight: "1px solid var(--bg-deep)" }}>
                          <div style={{
                            position: "absolute", left: 0, top: 0, bottom: 0, width: `${widthPct}%`,
                            background: `linear-gradient(180deg, ${ALGO_META[activeAlgo].color}, ${ALGO_META[activeAlgo].color}CC)`,
                            display: "flex", alignItems: "center", justifyContent: "center",
                            fontSize: 11.5, fontWeight: 700, color: "#0A1120", overflow: "hidden", transition: "width .25s linear", borderRadius: 3,
                          }}>
                            {widthPct > 30 ? seg.id : ""}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ display: "flex", minWidth: Math.max(totalSpan * 34, 300), marginTop: 4 }}>
                    {activeResult.gantt.map((seg, i) => (
                      <div key={i} className="font-mono" style={{ width: (seg.end - seg.start) * 34, fontSize: 10, color: "var(--text-3)", flexShrink: 0 }}>
                        {seg.start < curT ? seg.start : ""}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Event log */}
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={{ fontSize: 11, color: "var(--text-3)", fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em" }}>Event Log</div>
                </div>
                <div ref={logEndRef} className="panel-alt scrollbar-thin" style={{ maxHeight: 160, overflowY: "auto", padding: 10, fontFamily: "'JetBrains Mono',monospace", fontSize: 12 }}>
                  {visibleTimeline.length === 0 && <div style={{ color: "var(--text-3)" }}>No events yet.</div>}
                  {visibleTimeline.map((e, i) => (
                    <div key={i} style={{ padding: "2px 0", color: e.event === "COMPLETED" ? "var(--c-completed)" : e.event === "PREEMPTED" ? "var(--c-danger)" : e.event === "RUNNING" ? "var(--c-cpu)" : e.event === "ARRIVAL" ? "var(--c-ready)" : "var(--text-3)" }}>
                      [{String(e.t).padStart(2, "0")}] {e.note}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ================= FINAL RESULTS (active algo) ================= */}
          {results && activeAlgo && (
            <div className="panel" style={{ padding: 20, marginBottom: 18 }}>
              <SectionTitle
                icon={CheckCircle2}
                right={!isDone && <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>final values shown below — press Auto Run / Step to watch it unfold above</span>}
              >
                Final Results — {ALGO_META[activeAlgo].label}
              </SectionTitle>
              <div style={{ overflowX: "auto", marginBottom: 18 }} className="scrollbar-thin">
                <table>
                  <thead>
                    <tr>
                      <th>Process</th><th>AT</th><th>BT</th><th>CT</th><th>TAT</th><th>WT</th><th>Priority</th><th>Response</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results[activeAlgo].perProcess.map((p) => (
                      <tr key={p.id}>
                        <td style={{ fontWeight: 700, color: ALGO_META[activeAlgo].color }}>{p.id}</td>
                        <td>{p.at}</td><td>{p.bt}</td>
                        <td>{p.ct}</td><td>{p.tat}</td><td>{p.wt}</td>
                        <td>{p.priority}</td><td>{p.rt}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                <MetricCard label="Avg Waiting Time" value={results[activeAlgo].metrics.avgWT.toFixed(2)} color="var(--c-ready)" />
                <MetricCard label="Avg Turnaround Time" value={results[activeAlgo].metrics.avgTAT.toFixed(2)} color="var(--c-sjf)" />
                <MetricCard label="Avg Response Time" value={results[activeAlgo].metrics.avgRT.toFixed(2)} color="var(--c-priority)" />
                <MetricCard label="Throughput" value={results[activeAlgo].metrics.throughput.toFixed(2)} sub="proc/unit time" />
                <MetricCard label="CPU Utilization" value={`${results[activeAlgo].metrics.cpuUtil.toFixed(1)}%`} color="var(--c-cpu)" />
                <MetricCard label="Context Switches" value={results[activeAlgo].metrics.contextSwitches} />
              </div>
            </div>
          )}

          {/* ================= COMPARISON ================= */}
          {results && ranAlgos.length > 1 && (
            <div className="panel" style={{ padding: 20, marginBottom: 18 }}>
              <SectionTitle icon={Trophy}>Algorithm Comparison</SectionTitle>

              <div style={{ overflowX: "auto", marginBottom: 22 }} className="scrollbar-thin">
                <table>
                  <thead>
                    <tr>
                      <th>Metric</th>
                      {ranAlgos.map((a) => <th key={a} style={{ color: ALGO_META[a].color }}>{ALGO_META[a].label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      { label: "Avg Waiting Time", get: (m) => m.avgWT.toFixed(2), win: "wt" },
                      { label: "Avg Turnaround Time", get: (m) => m.avgTAT.toFixed(2), win: "tat" },
                      { label: "Avg Response Time", get: (m) => m.avgRT.toFixed(2), win: "rt" },
                      { label: "CPU Utilization", get: (m) => `${m.cpuUtil.toFixed(1)}%`, win: "cpu" },
                      { label: "Context Switches", get: (m) => m.contextSwitches, win: "cs" },
                    ].map((row) => (
                      <tr key={row.label}>
                        <td style={{ color: "var(--text-2)" }}>{row.label}</td>
                        {ranAlgos.map((a) => (
                          <td key={a} style={{ fontWeight: winners && winners[row.win] === a ? 700 : 400, color: winners && winners[row.win] === a ? "var(--c-completed)" : "var(--text-1)" }}>
                            {row.get(results[a].metrics)} {winners && winners[row.win] === a ? "🏆" : ""}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Bar charts */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 16, marginBottom: 22 }}>
                <div className="panel-alt" style={{ padding: 14, height: 260 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-2)", marginBottom: 6 }}>Average Waiting / Turnaround / Response Time</div>
                  <ResponsiveContainer width="100%" height="88%">
                    <BarChart data={barData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-soft)" />
                      <XAxis dataKey="name" tick={{ fill: "#9FB0CE", fontSize: 11 }} />
                      <YAxis tick={{ fill: "#9FB0CE", fontSize: 11 }} />
                      <Tooltip contentStyle={{ background: "#111A2C", border: "1px solid #223052", fontSize: 12 }} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="Avg Waiting" fill="var(--c-ready)" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="Avg Turnaround" fill="var(--c-sjf)" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="Avg Response" fill="var(--c-priority)" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="panel-alt" style={{ padding: 14, height: 260 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-2)", marginBottom: 6 }}>Overall Comparison Radar</div>
                  <ResponsiveContainer width="100%" height="88%">
                    <RadarChart data={radarData}>
                      <PolarGrid stroke="var(--border-soft)" />
                      <PolarAngleAxis dataKey="metric" tick={{ fill: "#9FB0CE", fontSize: 10.5 }} />
                      <PolarRadiusAxis tick={{ fill: "#6E7FA0", fontSize: 9 }} domain={[0, 100]} />
                      {ranAlgos.map((a) => (
                        <Radar key={a} name={ALGO_META[a].label} dataKey={ALGO_META[a].label} stroke={ALGO_META[a].color} fill={ALGO_META[a].color} fillOpacity={0.18} />
                      ))}
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Tooltip contentStyle={{ background: "#111A2C", border: "1px solid #223052", fontSize: 12 }} />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Winner callouts */}
              {winners && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12, marginBottom: 16 }}>
                  {[
                    { title: "Best Avg Waiting Time", a: winners.wt },
                    { title: "Best Response Time", a: winners.rt },
                    { title: "Best CPU Utilization", a: winners.cpu },
                  ].map((w) => (
                    <div key={w.title} className="panel-alt" style={{ padding: 14, borderLeft: `3px solid ${ALGO_META[w.a].color}` }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--text-3)", fontWeight: 700, textTransform: "uppercase" }}>
                        <Trophy size={13} style={{ color: "var(--c-cpu)" }} /> {w.title}
                      </div>
                      <div className="font-display" style={{ fontSize: 18, fontWeight: 700, color: ALGO_META[w.a].color, marginTop: 4 }}>{ALGO_META[w.a].label}</div>
                    </div>
                  ))}
                </div>
              )}
              <p style={{ fontSize: 12.5, color: "var(--text-2)", lineHeight: 1.6 }}>
                No single algorithm wins on every metric — the right choice depends on what matters for the workload.{" "}
                {winners && (
                  <>
                    <b style={{ color: ALGO_META[winners.wt].color }}>{ALGO_META[winners.wt].label}</b> produced the lowest average waiting time for this dataset, while{" "}
                    <b style={{ color: ALGO_META[winners.rt].color }}>{ALGO_META[winners.rt].label}</b> gave the fastest average response, which matters more for interactive workloads.{" "}
                    <b style={{ color: ALGO_META[winners.cpu].color }}>{ALGO_META[winners.cpu].label}</b> kept the CPU busiest overall.
                  </>
                )}
              </p>
            </div>
          )}

          {/* ================= EXPORT ================= */}
          {results && (
            <div className="panel" style={{ padding: 18, marginBottom: 18, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 12, color: "var(--text-3)", fontWeight: 600, marginRight: 4 }}>Export:</span>
              <button className="btn" onClick={exportCSV}><Download size={14} /> Export CSV</button>
              <button className="btn" onClick={printReport}><Printer size={14} /> Print Report</button>
            </div>
          )}

          {/* ================= ALGORITHM INFO CARDS ================= */}
          <div className="panel" style={{ padding: 20, marginBottom: 24 }}>
            <SectionTitle icon={Info}>Algorithm Reference</SectionTitle>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12 }}>
              {[
                { k: "fcfs", type: "Non-Preemptive", strategy: "Arrival Order", note: "Main Problem: Convoy Effect" },
                { k: "sjf", type: "Non-Preemptive (or SRTF)", strategy: "Shortest Burst", note: "Advantage: Low Average Waiting Time" },
                { k: "rr", type: "Preemptive", strategy: "Time Quantum", note: "Advantage: Fair CPU Sharing" },
                { k: "priority", type: "Preemptive / Non-Preemptive", strategy: "Priority Value", note: "Problem: Possible Starvation" },
              ].map((c) => (
                <div key={c.k} className="panel-alt" style={{ padding: 14, borderTop: `3px solid ${ALGO_META[c.k].color}` }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 6, color: ALGO_META[c.k].color }}>{ALGO_META[c.k].label}</div>
                  <div style={{ fontSize: 12, color: "var(--text-2)", lineHeight: 1.9 }}>
                    Type: {c.type}<br />Strategy: {c.strategy}<br />{c.note}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* ================= FOOTER ================= */}
          <div style={{ textAlign: "center", padding: "10px 0 4px", color: "var(--text-3)", fontSize: 11.5 }}>
            Submitted by <span style={{ color: "var(--text-2)", fontWeight: 600 }}>Sherwin Dias</span> · UID <span className="font-mono">24003142</span>
          </div>

        </div>
      </div>
    </div>
  );
}
