document.addEventListener("DOMContentLoaded", () => {
  const FIXED_DT = 0.05;
  const WARMUP_SECONDS = 60;
  const BENCHMARK_DURATION = 240;
  const THEME_STORAGE_KEY = "ai_traffic_theme_v1";

  const btnThemeToggle = document.getElementById("btnThemeToggle");
  function applyTheme(theme) {
    const chosen = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", chosen);
    if (btnThemeToggle) {
      btnThemeToggle.textContent = chosen === "dark" ? "Light Mode" : "Dark Mode";
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, chosen);
    } catch (e) {}
  }

  try {
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    if (savedTheme) applyTheme(savedTheme);
  } catch (e) {}

  if (btnThemeToggle) {
    btnThemeToggle.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(current === "dark" ? "light" : "dark");
    });
  }

  const btnHamburger = document.getElementById("btnHamburger");
  const navLinksEl = document.getElementById("navLinks");
  if (btnHamburger && navLinksEl) {
    btnHamburger.addEventListener("click", () => {
      const isOpen = navLinksEl.classList.toggle("open");
      btnHamburger.setAttribute("aria-expanded", String(isOpen));
    });
    navLinksEl.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", () => {
        navLinksEl.classList.remove("open");
        btnHamburger.setAttribute("aria-expanded", "false");
      });
    });
  }

  const navItems = Array.from(document.querySelectorAll(".nav-link"));
  const trackedSections = navItems
    .map((link) => {
      const id = (link.getAttribute("href") || "").replace("#", "");
      return { id, el: document.getElementById(id), link };
    })
    .filter((item) => item.el);

  function updateActiveNav() {
    const scrollPos = window.scrollY + 120;
    let currentId = trackedSections[0] ? trackedSections[0].id : "home";
    for (const item of trackedSections) {
      if (item.el.offsetTop <= scrollPos) {
        currentId = item.id;
      }
    }
    for (const item of trackedSections) {
      item.link.classList.toggle("active", item.id === currentId);
    }
  }
  window.addEventListener("scroll", updateActiveNav, { passive: true });
  updateActiveNav();

  function showToast(message) {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 3200);
  }

  const heroCanvas = document.getElementById("heroMiniCanvas");
  const heroSim = heroCanvas ? new TrafficSimulation(heroCanvas, new SeededRandom(707)) : null;
  if (heroSim) {
    heroSim.setController(new AdaptiveController(8, 30));
    heroSim.setArrivalRates({ N: 0.45, S: 0.4, E: 0.4, W: 0.35 });
  }

  const canvas = document.getElementById("trafficCanvas");
  const sim = new TrafficSimulation(canvas);

  const fixedDefaultController = new FixedTimeController(20);
  const adaptiveController = new AdaptiveController(8, 42);
  const aiController = new QLearningController();

  let activeController = fixedDefaultController;
  sim.setController(activeController);

  let isRunning = false;
  let isBusy = false;
  let speedMultiplier = 1;
  let lastFrameTime = null;
  let accumulator = 0;
  let chartUpdateTimer = 0;
  let previousAvgWait = null;
  let latestBenchmarkSummaries = [];

  const PRESETS = {
    normal: { N: 0.35, S: 0.35, E: 0.35, W: 0.35 },
    morning: { N: 0.90, S: 0.85, E: 0.25, W: 0.25 },
    evening: { N: 0.25, S: 0.30, E: 0.90, W: 0.85 },
    uneven: { N: 1.05, S: 0.15, E: 0.65, W: 0.10 }
  };

  const chartsAvailable = typeof Chart !== "undefined";
  let liveWaitChart = null;
  let trainingChart = null;
  let compareChart = null;

  if (!chartsAvailable) {
    const fallbackNote = "Chart.js unavailable: charts skipped, but simulation, training, and benchmark table work normally.";
    document.getElementById("liveWaitChartStatus").textContent = fallbackNote;
    document.getElementById("trainingChartStatus").textContent = fallbackNote;
    document.getElementById("compareChartStatus").textContent = fallbackNote;
  } else {
    const liveWaitCtx = document.getElementById("liveWaitChart").getContext("2d");
    liveWaitChart = new Chart(liveWaitCtx, {
      type: "line",
      data: {
        labels: [],
        datasets: [
          {
            label: "Avg Waiting Time (s)",
            data: [],
            borderColor: "#38bdf8",
            backgroundColor: "rgba(56, 189, 248, 0.15)",
            borderWidth: 2,
            tension: 0.25,
            fill: true,
            pointRadius: 2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        scales: {
          x: { ticks: { color: "#94a3b8", maxTicksLimit: 8 }, grid: { color: "rgba(148,163,184,0.14)" } },
          y: { beginAtZero: true, ticks: { color: "#94a3b8" }, grid: { color: "rgba(148,163,184,0.14)" } }
        },
        plugins: { legend: { labels: { color: "#cbd5e1" } } }
      }
    });

    const trainCtx = document.getElementById("trainingChart").getContext("2d");
    trainingChart = new Chart(trainCtx, {
      type: "line",
      data: {
        labels: aiController.rewardHistory.map((item) => `Ep ${item.episode}`),
        datasets: [
          {
            label: "Avg Episode Reward",
            data: aiController.rewardHistory.map((item) => item.reward),
            borderColor: "#10b981",
            backgroundColor: "rgba(16, 185, 129, 0.15)",
            borderWidth: 2,
            tension: 0.2,
            fill: true,
            pointRadius: 2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        scales: {
          x: { ticks: { color: "#94a3b8", maxTicksLimit: 8 }, grid: { color: "rgba(148,163,184,0.14)" } },
          y: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(148,163,184,0.14)" } }
        },
        plugins: { legend: { labels: { color: "#cbd5e1" } } }
      }
    });

    const compareCtx = document.getElementById("compareChart").getContext("2d");
    compareChart = new Chart(compareCtx, {
      type: "bar",
      data: {
        labels: ["Fixed-15s", "Fixed-20s", "Fixed-30s", "Adaptive", "AI"],
        datasets: [
          {
            label: "Mean Avg Wait (s)",
            data: [0, 0, 0, 0, 0],
            backgroundColor: ["#475569", "#38bdf8", "#818cf8", "#f59e0b", "#10b981"]
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { ticks: { color: "#cbd5e1" }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: "#94a3b8" }, grid: { color: "rgba(148,163,184,0.14)" } }
        },
        plugins: { legend: { labels: { color: "#cbd5e1" } } }
      }
    });
  }

  function refreshTrainingChart(history) {
    const statusEl = document.getElementById("trainingChartStatus");
    if (!history || history.length === 0) {
      statusEl.textContent = "No training episodes recorded yet.";
    } else {
      const firstEp = history[0].episode;
      const lastEp = history[history.length - 1].episode;
      statusEl.textContent = `Showing episodes Ep ${firstEp} to Ep ${lastEp} (${history.length} points).`;
    }
    if (!chartsAvailable || !trainingChart) return;
    trainingChart.data.labels = history.map((entry) => `Ep ${entry.episode}`);
    trainingChart.data.datasets[0].data = history.map((entry) => entry.reward);
    trainingChart.update();
  }

  refreshTrainingChart(aiController.rewardHistory);

  function updateTrainStatusText() {
    const statusEl = document.getElementById("trainStatus");
    const visitedCount = aiController.getVisitedStateCount();
    const unseenPct = aiController.getUnseenRatePct().toFixed(1);
    if (aiController.episodesTrained > 0) {
      statusEl.textContent = `Q-Table: ${aiController.episodesTrained} eps | ${visitedCount} states visited | Unseen encounters: ${unseenPct}% (${aiController.unseenEncounters}/${aiController.totalEvaluatedDecisions}) | Neutral action=0`;
    } else {
      statusEl.textContent = `Q-Table: Untrained (${visitedCount} states | Neutral action=0 on unseen states)`;
    }
  }
  updateTrainStatusText();

  function updateDashboardMetrics() {
    const m = sim.getMetrics();
    const phaseEl = document.getElementById("metricPhase");
    phaseEl.textContent = m.phaseLabel;
    phaseEl.className = "metric-value " + (m.phaseLabel.includes("GREEN") ? "highlight-cyan" : "");

    document.getElementById("metricCountdown").textContent = m.countdownText;

    const ringCircle = document.getElementById("phaseRingCircle");
    if (ringCircle) {
      const circumference = 94.25;
      ringCircle.style.strokeDashoffset = (circumference * (1 - m.progressRatio)).toFixed(2);
    }

    document.getElementById("metricAvgWait").textContent = `${m.avgWait.toFixed(1)} s`;

    const waitBadge = document.getElementById("waitTrendBadge");
    if (waitBadge) {
      if (previousAvgWait === null || Math.abs(m.avgWait - previousAvgWait) < 0.05) {
        waitBadge.textContent = "— Steady";
        waitBadge.className = "trend-pill neutral";
      } else if (m.avgWait < previousAvgWait) {
        waitBadge.textContent = "↓ Lower";
        waitBadge.className = "trend-pill positive";
      } else {
        waitBadge.textContent = "↑ Higher";
        waitBadge.className = "trend-pill negative";
      }
      previousAvgWait = m.avgWait;
    }

    document.getElementById("metricPassed").textContent = `${m.vehiclesPassed}`;
    document.getElementById("metricThroughput").textContent = `Throughput: ${m.throughputPerMin.toFixed(1)} veh/min`;

    document.getElementById("qNorth").textContent = `${m.queues.N}`;
    document.getElementById("qSouth").textContent = `${m.queues.S}`;
    document.getElementById("qEast").textContent = `${m.queues.E}`;
    document.getElementById("qWest").textContent = `${m.queues.W}`;
    document.getElementById("metricTotalQueue").textContent = `Total Queued (incl. pending): ${m.totalQueue}`;

    document.getElementById("ambulanceStatus").textContent = sim.ambulanceStatusMsg;
    const banner = document.getElementById("ambulanceBanner");
    if (banner) {
      banner.classList.toggle("hidden", sim.emergencyTargetPhase === null);
    }
  }

  function appendLiveChartPoint() {
    const m = sim.getMetrics();
    const label = `${sim.simTime.toFixed(0)}s`;
    const val = Number(m.avgWait.toFixed(2));
    const liveStatus = document.getElementById("liveWaitChartStatus");
    liveStatus.textContent = `Latest sample at ${label}: ${val.toFixed(1)} s avg wait.`;

    if (!chartsAvailable || !liveWaitChart) return;
    liveWaitChart.data.labels.push(label);
    liveWaitChart.data.datasets[0].data.push(val);
    if (liveWaitChart.data.labels.length > 60) {
      liveWaitChart.data.labels.shift();
      liveWaitChart.data.datasets[0].data.shift();
    }
    liveWaitChart.update();
  }

  function setControlsLocked(locked) {
    isBusy = locked;
    document.getElementById("btnStart").disabled = locked;
    document.getElementById("btnPause").disabled = locked;
    document.getElementById("btnReset").disabled = locked;
    document.getElementById("btnAmbulance").disabled = locked;
    document.getElementById("controllerSelect").disabled = locked;
    document.getElementById("trainEpisodesSelect").disabled = locked;
    document.getElementById("btnTrainAI").disabled = locked;
    document.getElementById("btnResetQ").disabled = locked;
    document.getElementById("btnCompare").disabled = locked;
    document.querySelectorAll(".preset-btn, .speed-btn").forEach((b) => {
      b.disabled = locked;
    });
    ["rateNorth", "rateSouth", "rateEast", "rateWest"].forEach((id) => {
      document.getElementById(id).disabled = locked;
    });
  }

  function startSimulation() {
    if (isBusy) return;
    if (!isRunning) {
      isRunning = true;
      lastFrameTime = performance.now();
      requestAnimationFrame(animationLoop);
      showToast("Simulation started");
    }
  }

  function pauseSimulation() {
    if (isRunning) {
      isRunning = false;
      lastFrameTime = null;
      showToast("Simulation paused");
    }
  }

  function resetSimulation() {
    if (isBusy) return;
    sim.reset();
    previousAvgWait = null;
    accumulator = 0;
    chartUpdateTimer = 0;
    document.getElementById("liveWaitChartStatus").textContent = "Simulation reset — waiting for samples.";
    if (chartsAvailable && liveWaitChart) {
      liveWaitChart.data.labels = [];
      liveWaitChart.data.datasets[0].data = [];
      liveWaitChart.update();
    }
    updateDashboardMetrics();
    sim.render();
    showToast("Simulation reset");
  }

  document.getElementById("btnStart").addEventListener("click", startSimulation);
  document.getElementById("btnPause").addEventListener("click", pauseSimulation);
  document.getElementById("btnReset").addEventListener("click", resetSimulation);

  document.querySelectorAll(".speed-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".speed-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      speedMultiplier = Number(btn.dataset.speed);
      showToast(`Speed set to ${speedMultiplier}x`);
    });
  });

  function triggerAmbulance() {
    if (isBusy) return;
    sim.spawnAmbulance();
    updateDashboardMetrics();
    sim.render();
    showToast("Emergency ambulance dispatched");
  }
  document.getElementById("btnAmbulance").addEventListener("click", triggerAmbulance);

  document.getElementById("controllerSelect").addEventListener("change", (e) => {
    const val = e.target.value;
    if (val === "fixed") {
      activeController = fixedDefaultController;
    } else if (val === "adaptive") {
      activeController = adaptiveController;
    } else {
      activeController = aiController;
      aiController.resetEvaluationCounters();
    }
    sim.setController(activeController);
    updateTrainStatusText();
    updateDashboardMetrics();
    showToast(`Controller: ${activeController.name}`);
  });

  function getSliderRates() {
    return {
      N: Number(document.getElementById("rateNorth").value),
      S: Number(document.getElementById("rateSouth").value),
      E: Number(document.getElementById("rateEast").value),
      W: Number(document.getElementById("rateWest").value)
    };
  }

  function syncSlidersToRates(rates) {
    document.getElementById("rateNorth").value = rates.N.toFixed(2);
    document.getElementById("rateSouth").value = rates.S.toFixed(2);
    document.getElementById("rateEast").value = rates.E.toFixed(2);
    document.getElementById("rateWest").value = rates.W.toFixed(2);
    document.getElementById("valNorth").textContent = rates.N.toFixed(2);
    document.getElementById("valSouth").textContent = rates.S.toFixed(2);
    document.getElementById("valEast").textContent = rates.E.toFixed(2);
    document.getElementById("valWest").textContent = rates.W.toFixed(2);
    sim.setArrivalRates(rates);
  }

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const presetKey = btn.dataset.preset;
      if (PRESETS[presetKey]) {
        syncSlidersToRates(PRESETS[presetKey]);
        showToast(`Preset applied: ${btn.textContent}`);
      }
    });
  });

  ["North", "South", "East", "West"].forEach((dir) => {
    const slider = document.getElementById(`rate${dir}`);
    const label = document.getElementById(`val${dir}`);
    slider.addEventListener("input", () => {
      label.textContent = Number(slider.value).toFixed(2);
      document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("active"));
      sim.setArrivalRates(getSliderRates());
    });
  });

  const trainer = new AITrainer(aiController, (rng) => new TrafficSimulation(null, rng));
  const btnCancelTrain = document.getElementById("btnCancelTrain");

  document.getElementById("btnTrainAI").addEventListener("click", () => {
    if (isBusy) return;
    pauseSimulation();
    setControlsLocked(true);
    btnCancelTrain.disabled = false;

    const totalEpisodes = Number(document.getElementById("trainEpisodesSelect").value) || 240;
    const progressBar = document.getElementById("trainProgressBar");
    const statusEl = document.getElementById("trainStatus");
    progressBar.style.width = "0%";
    statusEl.textContent = `Training isolated candidate agent (0/${totalEpisodes} episodes)...`;

    trainer.train(
      totalEpisodes,
      getSliderRates(),
      (done, total, history) => {
        const pct = Math.round((done / total) * 100);
        progressBar.style.width = `${pct}%`;
        statusEl.textContent = `Training isolated candidate agent: ${done}/${total} episodes (${pct}%)...`;
        refreshTrainingChart(history);
      },
      (trainedTotal, history) => {
        progressBar.style.width = "100%";
        btnCancelTrain.disabled = true;
        setControlsLocked(false);
        refreshTrainingChart(history);
        updateTrainStatusText();
        showToast(`AI training complete (${trainedTotal} episodes)`);
      },
      (done, total) => {
        btnCancelTrain.disabled = true;
        setControlsLocked(false);
        updateTrainStatusText();
        showToast(`Training cancelled at ${done}/${total} episodes`);
      }
    );
  });

  btnCancelTrain.addEventListener("click", () => {
    trainer.cancel();
  });

  document.getElementById("btnResetQ").addEventListener("click", () => {
    if (isBusy) return;
    aiController.clearStorage();
    document.getElementById("trainProgressBar").style.width = "0%";
    refreshTrainingChart([]);
    updateTrainStatusText();
    showToast("Q-table cleared");
  });

  function meanAndSd(values) {
    const n = values.length;
    if (n === 0) return { mean: 0, sd: 0 };
    const mean = values.reduce((acc, v) => acc + v, 0) / n;
    const variance = values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / n;
    return { mean, sd: Math.sqrt(variance) };
  }

  function runSingleBenchmarkTrial(makeController, seed, rates) {
    const arrivalRng = new SeededRandom(seed);
    const trialSim = new TrafficSimulation(null, arrivalRng);
    trialSim.setArrivalRates(rates);
    const ctrl = makeController();
    trialSim.setController(ctrl);

    const warmupSteps = Math.floor(WARMUP_SECONDS / FIXED_DT);
    for (let i = 0; i < warmupSteps; i++) {
      trialSim.step(FIXED_DT);
    }

    trialSim.vehiclesPassed = 0;
    trialSim.completedWaitSum = 0;
    trialSim.completedCount = 0;
    trialSim.queueSamples = [];
    const measureStartTime = trialSim.simTime;

    const measureSteps = Math.floor(BENCHMARK_DURATION / FIXED_DT);
    for (let i = 0; i < measureSteps; i++) {
      trialSim.step(FIXED_DT);
    }

    const metrics = trialSim.getMetrics();
    const measuredDuration = Math.max(1, trialSim.simTime - measureStartTime);
    const measuredThroughput = (trialSim.vehiclesPassed / measuredDuration) * 60;

    return {
      avgWait: metrics.avgWait,
      throughput: measuredThroughput,
      avgQueue: metrics.avgQueue,
      arrivalSignature: metrics.arrivalSignature
    };
  }

  let benchmarkCancelRequested = false;
  const btnCancelBenchmark = document.getElementById("btnCancelBenchmark");
  btnCancelBenchmark.addEventListener("click", () => {
    benchmarkCancelRequested = true;
  });

  function renderBenchmarkTable(summaries, baseWait) {
    const tbody = document.getElementById("benchmarkTableBody");
    const minWait = Math.min(...summaries.map((s) => s.wait.mean));
    const maxTp = Math.max(...summaries.map((s) => s.tp.mean));
    const minQ = Math.min(...summaries.map((s) => s.q.mean));

    tbody.innerHTML = summaries
      .map((s) => {
        const pctDiff = baseWait > 0 ? ((s.wait.mean - baseWait) / baseWait) * 100 : 0;
        const diffLabel =
          Math.abs(pctDiff) < 0.05
            ? "0.0% baseline"
            : pctDiff < 0
            ? `<span class="badge-good">↓ ${pctDiff.toFixed(1)}%</span>`
            : `<span class="badge-bad">↑ +${pctDiff.toFixed(1)}%</span>`;

        const waitCls = Math.abs(s.wait.mean - minWait) < 1e-6 ? "best-cell" : "";
        const tpCls = Math.abs(s.tp.mean - maxTp) < 1e-6 ? "best-cell" : "";
        const qCls = Math.abs(s.q.mean - minQ) < 1e-6 ? "best-cell" : "";

        return `
          <tr>
            <td><strong>${s.label}</strong></td>
            <td class="${waitCls}">${s.wait.mean.toFixed(2)} &plusmn; ${s.wait.sd.toFixed(2)}</td>
            <td>${diffLabel}</td>
            <td class="${tpCls}">${s.tp.mean.toFixed(1)} &plusmn; ${s.tp.sd.toFixed(1)}</td>
            <td class="${qCls}">${s.q.mean.toFixed(2)} &plusmn; ${s.q.sd.toFixed(2)}</td>
          </tr>
        `;
      })
      .join("");
  }

  document.getElementById("btnCompare").addEventListener("click", () => {
    if (isBusy) return;
    pauseSimulation();
    setControlsLocked(true);
    btnCancelBenchmark.disabled = false;
    benchmarkCancelRequested = false;

    const rates = getSliderRates();
    const specs = [
      { key: "Fixed-15s", label: "Fixed-Time (15s)", factory: () => new FixedTimeController(15) },
      { key: "Fixed-20s", label: "Fixed-Time (20s)", factory: () => new FixedTimeController(20) },
      { key: "Fixed-30s", label: "Fixed-Time (30s)", factory: () => new FixedTimeController(30) },
      { key: "Adaptive", label: "Adaptive (8s–42s)", factory: () => new AdaptiveController(8, 42) },
      { key: "AI", label: "AI (Q-Learning)", factory: () => aiController }
    ];

    const collected = {};
    for (const sp of specs) {
      collected[sp.key] = { waits: [], tps: [], qs: [], sigs: [] };
    }

    const totalSeeds = UNSEEN_BENCHMARK_SEEDS.length;
    let seedIdx = 0;
    const progressBar = document.getElementById("benchmarkProgressBar");
    const statusEl = document.getElementById("compareStatus");
    const fairnessEl = document.getElementById("fairnessCheckStatus");
    progressBar.style.width = "0%";

    aiController.resetEvaluationCounters();

    const stepBenchmarkBatch = () => {
      if (benchmarkCancelRequested) {
        btnCancelBenchmark.disabled = true;
        setControlsLocked(false);
        statusEl.textContent = `Benchmark cancelled at seed ${seedIdx}/${totalSeeds}.`;
        showToast("Benchmark cancelled");
        return;
      }

      const endIdx = Math.min(seedIdx + 2, totalSeeds);
      for (; seedIdx < endIdx; seedIdx++) {
        const seed = UNSEEN_BENCHMARK_SEEDS[seedIdx];
        for (const sp of specs) {
          const res = runSingleBenchmarkTrial(sp.factory, seed, rates);
          collected[sp.key].waits.push(res.avgWait);
          collected[sp.key].tps.push(res.throughput);
          collected[sp.key].qs.push(res.avgQueue);
          collected[sp.key].sigs.push(res.arrivalSignature);
        }
      }

      const pct = Math.round((seedIdx / totalSeeds) * 100);
      progressBar.style.width = `${pct}%`;
      statusEl.textContent = `Evaluating unseen seeds: ${seedIdx}/${totalSeeds} (${pct}%)...`;

      if (seedIdx < totalSeeds) {
        setTimeout(stepBenchmarkBatch, 5);
        return;
      }

      let identicalSeedCount = 0;
      for (let i = 0; i < totalSeeds; i++) {
        const firstSig = collected[specs[0].key].sigs[i];
        const allMatch =
          Boolean(firstSig) &&
          specs.every((sp) => collected[sp.key].sigs[i] === firstSig);
        if (allMatch) identicalSeedCount++;
      }

      const summaries = specs.map((sp) => ({
        key: sp.key,
        label: sp.label,
        wait: meanAndSd(collected[sp.key].waits),
        tp: meanAndSd(collected[sp.key].tps),
        q: meanAndSd(collected[sp.key].qs)
      }));

      latestBenchmarkSummaries = summaries;
      const fixed20 = summaries.find((s) => s.key === "Fixed-20s");
      renderBenchmarkTable(summaries, fixed20 ? fixed20.wait.mean : 0);

      document.getElementById("compareChartStatus").textContent = `Mean waiting time across ${totalSeeds} unseen seeds (60s warm-up + 240s measurement).`;
      if (chartsAvailable && compareChart) {
        compareChart.data.labels = summaries.map((s) => s.key);
        compareChart.data.datasets[0].data = summaries.map((s) => Number(s.wait.mean.toFixed(2)));
        compareChart.update();
      }

      updateTrainStatusText();
      statusEl.textContent = `Completed across ${totalSeeds} unseen seeds (${WARMUP_SECONDS}s warm-up + ${BENCHMARK_DURATION}s measurement) at rates N=${rates.N}, S=${rates.S}, E=${rates.E}, W=${rates.W}.`;
      fairnessEl.textContent = `Arrival Fairness Check: ${identicalSeedCount}/${totalSeeds} seeds produced identical arrival traces across all 5 controllers.`;

      btnCancelBenchmark.disabled = true;
      setControlsLocked(false);
      showToast("Benchmark complete");
    };

    setTimeout(stepBenchmarkBatch, 5);
  });

  document.getElementById("btnExportCsv").addEventListener("click", () => {
    if (!latestBenchmarkSummaries.length) {
      showToast("Run benchmark first to export CSV");
      return;
    }
    const lines = ["Controller,AvgWaitMean_s,AvgWaitSD_s,ThroughputMean_vehPerMin,ThroughputSD_vehPerMin,QueueMean_veh,QueueSD_veh"];
    for (const s of latestBenchmarkSummaries) {
      lines.push(
        `"${s.label}",${s.wait.mean.toFixed(3)},${s.wait.sd.toFixed(3)},${s.tp.mean.toFixed(2)},${s.tp.sd.toFixed(2)},${s.q.mean.toFixed(3)},${s.q.sd.toFixed(3)}`
      );
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "traffic_controller_benchmark.csv";
    a.click();
    URL.revokeObjectURL(url);
    showToast("CSV exported");
  });

  document.getElementById("btnCopySummary").addEventListener("click", () => {
    if (!latestBenchmarkSummaries.length) {
      showToast("Run benchmark first to copy summary");
      return;
    }
    const text = latestBenchmarkSummaries
      .map(
        (s) =>
          `${s.label}: Wait ${s.wait.mean.toFixed(2)} ± ${s.wait.sd.toFixed(2)}s | Throughput ${s.tp.mean.toFixed(1)} ± ${s.tp.sd.toFixed(1)} veh/min | Queue ${s.q.mean.toFixed(2)} ± ${s.q.sd.toFixed(2)} veh`
      )
      .join("\n");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => showToast("Summary copied to clipboard"),
        () => showToast("Clipboard blocked by browser")
      );
    } else {
      showToast("Clipboard unavailable in this browser");
    }
  });

  document.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (e.code === "Space") {
      e.preventDefault();
      if (isRunning) pauseSimulation();
      else startSimulation();
    } else if (e.key === "r" || e.key === "R") {
      resetSimulation();
    } else if (e.key === "a" || e.key === "A") {
      triggerAmbulance();
    }
  });

  function animationLoop(timestamp) {
    if (!isRunning) return;
    if (lastFrameTime === null) lastFrameTime = timestamp;

    const rawDelta = Math.min(0.1, Math.max(0, (timestamp - lastFrameTime) / 1000));
    lastFrameTime = timestamp;
    accumulator += rawDelta * speedMultiplier;

    let stepsRun = 0;
    while (accumulator >= FIXED_DT && stepsRun < 20) {
      sim.step(FIXED_DT);
      accumulator -= FIXED_DT;
      stepsRun++;
    }

    sim.render();
    updateDashboardMetrics();

    chartUpdateTimer += rawDelta;
    if (chartUpdateTimer >= 1.0) {
      chartUpdateTimer = 0;
      appendLiveChartPoint();
    }

    requestAnimationFrame(animationLoop);
  }

  let heroLastTime = null;
  function heroLoop(ts) {
    if (!heroSim) return;
    if (heroLastTime === null) heroLastTime = ts;
    const dt = Math.min(0.05, Math.max(0.01, (ts - heroLastTime) / 1000));
    heroLastTime = ts;
    heroSim.step(dt);
    heroSim.render();
    requestAnimationFrame(heroLoop);
  }
  if (heroSim) requestAnimationFrame(heroLoop);

  updateDashboardMetrics();
  sim.render();
});