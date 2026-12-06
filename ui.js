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
    }, 3000);
  }

  function roundToStep(val, step = 0.05, minVal = 0.05, maxVal = 0.90) {
    const snapped = Math.round(val / step) * step;
    return Number(Math.max(minVal, Math.min(maxVal, snapped)).toFixed(2));
  }

  const heroCanvas = document.getElementById("heroMiniCanvas");
  const heroSim = heroCanvas ? new TrafficSimulation(heroCanvas, new SeededRandom(707)) : null;
  if (heroSim) {
    heroSim.setController(new AdaptiveController(8, 30, 6));
    heroSim.setArrivalRates({ N: 0.16, S: 0.16, E: 0.16, W: 0.16 });
  }

  const canvas = document.getElementById("trafficCanvas");
  const sim = new TrafficSimulation(canvas);

  const saturationThroughputPerMin = sim.measureSaturationThroughput(20, 60, 240, 4242);
  const saturationPerSec = saturationThroughputPerMin / 60;

  function buildCalibratedPresets(satCapPerSec) {
    const lightPerRoad = roundToStep((satCapPerSec * 0.35) / 4);
    const normalPerRoad = roundToStep((satCapPerSec * 0.70) / 4);
    const heavyPerRoad = roundToStep((satCapPerSec * 0.90) / 4);

    const morningTargetSec = satCapPerSec * 0.75;
    const morningNS = roundToStep((morningTargetSec * 0.38) / 2);
    const morningEW = roundToStep((morningTargetSec * 0.12) / 2);

    const eveningTargetSec = satCapPerSec * 0.75;
    const eveningNS = roundToStep((eveningTargetSec * 0.12) / 2);
    const eveningEW = roundToStep((eveningTargetSec * 0.38) / 2);

    const unevenTargetSec = satCapPerSec * 0.70;
    const unevenN = roundToStep(unevenTargetSec * 0.45);
    const unevenS = roundToStep(unevenTargetSec * 0.10);
    const unevenE = roundToStep(unevenTargetSec * 0.35);
    const unevenW = roundToStep(unevenTargetSec * 0.10);

    return {
      light: {
        label: "Light",
        desc: "~35% capacity",
        rates: { N: lightPerRoad, S: lightPerRoad, E: lightPerRoad, W: lightPerRoad }
      },
      normal: {
        label: "Normal",
        desc: "~70% capacity",
        rates: { N: normalPerRoad, S: normalPerRoad, E: normalPerRoad, W: normalPerRoad }
      },
      heavy: {
        label: "Heavy",
        desc: "~90% capacity",
        rates: { N: heavyPerRoad, S: heavyPerRoad, E: heavyPerRoad, W: heavyPerRoad }
      },
      morning: {
        label: "Morning Peak",
        desc: "N/S heavy (~75% cap)",
        rates: { N: morningNS, S: morningNS, E: morningEW, W: morningEW }
      },
      evening: {
        label: "Evening Peak",
        desc: "E/W heavy (~75% cap)",
        rates: { N: eveningNS, S: eveningNS, E: eveningEW, W: eveningEW }
      },
      uneven: {
        label: "Uneven Load",
        desc: "Asymmetric (~70% cap)",
        rates: { N: unevenN, S: unevenS, E: unevenE, W: unevenW }
      }
    };
  }

  const PRESET_CONFIGS = buildCalibratedPresets(saturationPerSec);

  function getPresetRatesMap() {
    const map = {};
    for (const k of Object.keys(PRESET_CONFIGS)) {
      map[k] = PRESET_CONFIGS[k].rates;
    }
    return map;
  }

  function formatDemandVsCapacity(rates) {
    const totalVehPerMin = Number(((rates.N + rates.S + rates.E + rates.W) * 60).toFixed(1));
    const pctCap =
      saturationThroughputPerMin > 0
        ? Math.round((totalVehPerMin / saturationThroughputPerMin) * 100)
        : 0;
    return `${totalVehPerMin} / ${saturationThroughputPerMin.toFixed(1)} veh/min (${pctCap}% of measured saturation capacity)`;
  }

  function updatePresetTitlesAndCapacity() {
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      const key = btn.dataset.preset;
      const cfg = PRESET_CONFIGS[key];
      if (cfg) {
        const r = cfg.rates;
        btn.title = `${cfg.label} (${cfg.desc}): N=${r.N}, S=${r.S}, E=${r.E}, W=${r.W} veh/s [${formatDemandVsCapacity(r)}]`;
      }
    });
    const capEl = document.getElementById("capacityInfoText");
    if (capEl) {
      capEl.textContent = `Measured Saturation Capacity: ${saturationThroughputPerMin.toFixed(1)} veh/min (Fixed-20s, 60s warm-up + 240s run).`;
    }
  }

  const fixedDefaultController = new FixedTimeController(20);
  const adaptiveController = new AdaptiveController(8, 42, 6);
  const aiController = new QLearningController();

  let activeController = fixedDefaultController;
  sim.setController(activeController);

  let isRunning = false;
  let isBusy = false;
  let rafId = null;
  let speedMultiplier = 1;
  let lastFrameTime = null;
  let accumulator = 0;
  let chartUpdateTimer = 0;
  let previousAvgWait = null;
  let latestBenchmarkReport = null;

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
            label: "Mean Avg Wait Across Presets (s)",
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

  function stopAnimationLoop() {
    isRunning = false;
    lastFrameTime = null;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function startSimulation() {
    if (isBusy || isRunning || rafId !== null) return;
    isRunning = true;
    lastFrameTime = performance.now();
    rafId = requestAnimationFrame(animationLoop);
    showToast("Simulation started");
  }

  function pauseSimulation() {
    if (!isRunning && rafId === null) return;
    stopAnimationLoop();
    showToast("Simulation paused");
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
      const cfg = PRESET_CONFIGS[presetKey];
      if (cfg) {
        syncSlidersToRates(cfg.rates);
        showToast(`Preset: ${cfg.label} (${formatDemandVsCapacity(cfg.rates)})`);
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

  updatePresetTitlesAndCapacity();
  syncSlidersToRates(PRESET_CONFIGS.normal.rates);

  const trainer = new AITrainer(
    aiController,
    (rng) => new TrafficSimulation(null, rng),
    getPresetRatesMap
  );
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

  function pairedDiffCi95(aiWaits, bestFixedWaits) {
    const n = Math.min(aiWaits.length, bestFixedWaits.length);
    if (n === 0) return { meanDiff: 0, low: 0, high: 0, wins: 0, losses: 0, ties: 0 };
    const diffs = [];
    let wins = 0;
    let losses = 0;
    let ties = 0;
    for (let i = 0; i < n; i++) {
      const d = aiWaits[i] - bestFixedWaits[i];
      diffs.push(d);
      if (d < -0.01) wins++;
      else if (d > 0.01) losses++;
      else ties++;
    }
    const meanDiff = diffs.reduce((a, b) => a + b, 0) / n;
    const variance = diffs.reduce((a, b) => a + Math.pow(b - meanDiff, 2), 0) / n;
    const se = Math.sqrt(variance / n);
    const margin = 1.96 * se;
    return {
      meanDiff,
      low: meanDiff - margin,
      high: meanDiff + margin,
      wins,
      losses,
      ties
    };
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

  function renderPresetSummaryCards(presetReports) {
    const container = document.getElementById("presetSummaryStrip");
    if (!container) return;
    container.innerHTML = presetReports
      .map((pr) => {
        const ci = pr.aiPaired;
        const ciText = `${ci.meanDiff >= 0 ? "+" : ""}${ci.meanDiff.toFixed(2)}s [${ci.low.toFixed(2)}, ${ci.high.toFixed(2)}]`;
        return `
          <div class="preset-summary-card">
            <strong>${pr.presetLabel}</strong>
            <div>Demand: ${formatDemandVsCapacity(pr.rates)}</div>
            <div>Best Fixed Wait: ${pr.bestFixedWait.toFixed(2)}s | AI Wait: ${pr.aiWaitMean.toFixed(2)}s</div>
            <div>AI vs Best Fixed 95% CI: ${ciText} | W/L/T: ${ci.wins}/${ci.losses}/${ci.ties}</div>
          </div>
        `;
      })
      .join("");
  }

  function renderBenchmarkRows(presetReports) {
    const tbody = document.getElementById("benchmarkTableBody");
    const rowsHtml = [];

    for (const pr of presetReports) {
      const minWait = Math.min(...pr.controllers.map((c) => c.wait.mean));
      const maxTp = Math.max(...pr.controllers.map((c) => c.tp.mean));
      const minQ = Math.min(...pr.controllers.map((c) => c.q.mean));

      for (const c of pr.controllers) {
        const pctDiff = pr.bestFixedWait > 0 ? ((c.wait.mean - pr.bestFixedWait) / pr.bestFixedWait) * 100 : 0;
        const diffLabel =
          Math.abs(pctDiff) < 0.05
            ? "0.0% vs best fixed"
            : pctDiff < 0
            ? `<span class="badge-good">↓ ${pctDiff.toFixed(1)}%</span>`
            : `<span class="badge-bad">↑ +${pctDiff.toFixed(1)}%</span>`;

        const waitCls = Math.abs(c.wait.mean - minWait) < 1e-6 ? "best-cell" : "";
        const tpCls = Math.abs(c.tp.mean - maxTp) < 1e-6 ? "best-cell" : "";
        const qCls = Math.abs(c.q.mean - minQ) < 1e-6 ? "best-cell" : "";

        const ciCell =
          c.key === "AI"
            ? `${pr.aiPaired.meanDiff >= 0 ? "+" : ""}${pr.aiPaired.meanDiff.toFixed(2)} (${pr.aiPaired.low.toFixed(2)} to ${pr.aiPaired.high.toFixed(2)})`
            : "—";

        const wltCell =
          c.key === "AI"
            ? `${pr.aiPaired.wins}W / ${pr.aiPaired.losses}L / ${pr.aiPaired.ties}T`
            : "—";

        rowsHtml.push(`
          <tr>
            <td><strong>${pr.presetLabel}</strong> &mdash; ${c.label}</td>
            <td class="${waitCls}">${c.wait.mean.toFixed(2)} &plusmn; ${c.wait.sd.toFixed(2)}</td>
            <td>${diffLabel}</td>
            <td>${ciCell}</td>
            <td>${wltCell}</td>
            <td class="${tpCls}">${c.tp.mean.toFixed(1)} &plusmn; ${c.tp.sd.toFixed(1)}</td>
            <td class="${qCls}">${c.q.mean.toFixed(2)} &plusmn; ${c.q.sd.toFixed(2)}</td>
          </tr>
        `);
      }
    }

    tbody.innerHTML = rowsHtml.join("");
  }

  document.getElementById("btnCompare").addEventListener("click", () => {
    if (isBusy) return;
    pauseSimulation();
    setControlsLocked(true);
    btnCancelBenchmark.disabled = false;
    benchmarkCancelRequested = false;

    const presetKeys = Object.keys(PRESET_CONFIGS);
    const ctrlSpecs = [
      { key: "Fixed-15s", label: "Fixed-Time (15s)", isFixed: true, factory: () => new FixedTimeController(15) },
      { key: "Fixed-20s", label: "Fixed-Time (20s)", isFixed: true, factory: () => new FixedTimeController(20) },
      { key: "Fixed-30s", label: "Fixed-Time (30s)", isFixed: true, factory: () => new FixedTimeController(30) },
      { key: "Adaptive", label: "Adaptive (8s–42s)", isFixed: false, factory: () => new AdaptiveController(8, 42, 6) },
      { key: "AI", label: "AI (Q-Learning)", isFixed: false, factory: () => aiController }
    ];

    const seedsPerPreset = UNSEEN_BENCHMARK_SEEDS.length;
    const totalTasks = presetKeys.length * seedsPerPreset;
    let completedTasks = 0;
    let presetIdx = 0;
    let seedIdx = 0;

    const rawByPreset = {};
    for (const pk of presetKeys) {
      rawByPreset[pk] = {};
      for (const sp of ctrlSpecs) {
        rawByPreset[pk][sp.key] = { waits: [], tps: [], qs: [], sigs: [] };
      }
    }

    const progressBar = document.getElementById("benchmarkProgressBar");
    const statusEl = document.getElementById("compareStatus");
    const fairnessEl = document.getElementById("fairnessCheckStatus");
    progressBar.style.width = "0%";
    aiController.resetEvaluationCounters();

    const stepBenchmarkBatch = () => {
      if (benchmarkCancelRequested) {
        btnCancelBenchmark.disabled = true;
        setControlsLocked(false);
        statusEl.textContent = `Benchmark cancelled at ${completedTasks}/${totalTasks} seed runs.`;
        showToast("Benchmark cancelled");
        return;
      }

      let runsInBatch = 0;
      while (runsInBatch < 3 && presetIdx < presetKeys.length) {
        const pk = presetKeys[presetIdx];
        const rates = PRESET_CONFIGS[pk].rates;
        const seed = UNSEEN_BENCHMARK_SEEDS[seedIdx];

        for (const sp of ctrlSpecs) {
          const res = runSingleBenchmarkTrial(sp.factory, seed, rates);
          rawByPreset[pk][sp.key].waits.push(res.avgWait);
          rawByPreset[pk][sp.key].tps.push(res.throughput);
          rawByPreset[pk][sp.key].qs.push(res.avgQueue);
          rawByPreset[pk][sp.key].sigs.push(res.arrivalSignature);
        }

        completedTasks++;
        runsInBatch++;
        seedIdx++;
        if (seedIdx >= seedsPerPreset) {
          seedIdx = 0;
          presetIdx++;
        }
      }

      const pct = Math.round((completedTasks / totalTasks) * 100);
      progressBar.style.width = `${pct}%`;
      const activePresetLabel =
        presetIdx < presetKeys.length ? PRESET_CONFIGS[presetKeys[presetIdx]].label : "Finalizing";
      statusEl.textContent = `Evaluating all presets (${activePresetLabel}): ${completedTasks}/${totalTasks} seed runs (${pct}%)...`;

      if (completedTasks < totalTasks) {
        setTimeout(stepBenchmarkBatch, 5);
        return;
      }

      let totalIdenticalSeeds = 0;
      const presetReports = [];

      for (const pk of presetKeys) {
        const cfg = PRESET_CONFIGS[pk];
        let identicalInPreset = 0;
        for (let i = 0; i < seedsPerPreset; i++) {
          const firstSig = rawByPreset[pk][ctrlSpecs[0].key].sigs[i];
          const allMatch =
            Boolean(firstSig) &&
            ctrlSpecs.every((sp) => rawByPreset[pk][sp.key].sigs[i] === firstSig);
          if (allMatch) {
            identicalInPreset++;
            totalIdenticalSeeds++;
          }
        }

        const ctrlSummaries = ctrlSpecs.map((sp) => ({
          key: sp.key,
          label: sp.label,
          isFixed: sp.isFixed,
          wait: meanAndSd(rawByPreset[pk][sp.key].waits),
          tp: meanAndSd(rawByPreset[pk][sp.key].tps),
          q: meanAndSd(rawByPreset[pk][sp.key].qs),
          rawWaits: rawByPreset[pk][sp.key].waits
        }));

        const fixedSummaries = ctrlSummaries.filter((c) => c.isFixed);
        let bestFixed = fixedSummaries[0];
        for (const fs of fixedSummaries) {
          if (fs.wait.mean < bestFixed.wait.mean) bestFixed = fs;
        }

        const aiSummary = ctrlSummaries.find((c) => c.key === "AI");
        const bestFixedPerSeed = [];
        for (let i = 0; i < seedsPerPreset; i++) {
          let seedBest = fixedSummaries[0].rawWaits[i];
          for (const fs of fixedSummaries) {
            if (fs.rawWaits[i] < seedBest) seedBest = fs.rawWaits[i];
          }
          bestFixedPerSeed.push(seedBest);
        }

        const aiPaired = pairedDiffCi95(aiSummary.rawWaits, bestFixedPerSeed);

        presetReports.push({
          presetKey: pk,
          presetLabel: cfg.label,
          rates: cfg.rates,
          identicalSeeds: identicalInPreset,
          totalSeeds: seedsPerPreset,
          controllers: ctrlSummaries,
          bestFixedKey: bestFixed.key,
          bestFixedWait: bestFixed.wait.mean,
          aiWaitMean: aiSummary.wait.mean,
          aiPaired
        });
      }

      const overallByController = ctrlSpecs.map((sp) => {
        const allWaits = [];
        for (const pr of presetReports) {
          const cs = pr.controllers.find((c) => c.key === sp.key);
          allWaits.push(...cs.rawWaits);
        }
        return {
          key: sp.key,
          label: sp.label,
          waitMean: meanAndSd(allWaits).mean
        };
      });

      latestBenchmarkReport = {
        saturationThroughputPerMin,
        presetReports,
        overallByController
      };

      renderPresetSummaryCards(presetReports);
      renderBenchmarkRows(presetReports);

      document.getElementById("compareChartStatus").textContent = `Mean waiting time across ${presetKeys.length} presets (${seedsPerPreset} unseen seeds each, 60s warm-up + 240s measurement).`;
      if (chartsAvailable && compareChart) {
        compareChart.data.labels = overallByController.map((c) => c.key);
        compareChart.data.datasets[0].data = overallByController.map((c) => Number(c.waitMean.toFixed(2)));
        compareChart.update();
      }

      updateTrainStatusText();
      statusEl.textContent = `Completed all ${presetKeys.length} presets x ${seedsPerPreset} unseen seeds (${WARMUP_SECONDS}s warm-up + ${BENCHMARK_DURATION}s measurement). Saturation capacity: ${saturationThroughputPerMin.toFixed(1)} veh/min.`;
      fairnessEl.textContent = `Arrival Fairness Check: ${totalIdenticalSeeds}/${totalTasks} preset-seed runs produced identical arrival logs across all 5 controllers.`;

      btnCancelBenchmark.disabled = true;
      setControlsLocked(false);
      showToast("All-preset benchmark complete");
    };

    setTimeout(stepBenchmarkBatch, 5);
  });

  document.getElementById("btnExportCsv").addEventListener("click", () => {
    if (!latestBenchmarkReport || !latestBenchmarkReport.presetReports.length) {
      showToast("Run benchmark first to export CSV");
      return;
    }
    const lines = [
      "Preset,DemandVehPerMin,SaturationCapVehPerMin,CapacityPct,Controller,AvgWaitMean_s,AvgWaitSD_s,BestFixedWait_s,DiffVsBestFixed_s,Paired95CI_Low_s,Paired95CI_High_s,AI_Wins,AI_Losses,AI_Ties,ThroughputMean_vehPerMin,ThroughputSD_vehPerMin,QueueMean_veh,QueueSD_veh"
    ];
    for (const pr of latestBenchmarkReport.presetReports) {
      const demandMin = Number(((pr.rates.N + pr.rates.S + pr.rates.E + pr.rates.W) * 60).toFixed(2));
      const capPct =
        latestBenchmarkReport.saturationThroughputPerMin > 0
          ? Number(((demandMin / latestBenchmarkReport.saturationThroughputPerMin) * 100).toFixed(1))
          : 0;
      for (const c of pr.controllers) {
        const isAi = c.key === "AI";
        const diffVal = isAi ? pr.aiPaired.meanDiff.toFixed(3) : "";
        const ciLow = isAi ? pr.aiPaired.low.toFixed(3) : "";
        const ciHigh = isAi ? pr.aiPaired.high.toFixed(3) : "";
        const wins = isAi ? pr.aiPaired.wins : "";
        const losses = isAi ? pr.aiPaired.losses : "";
        const ties = isAi ? pr.aiPaired.ties : "";
        lines.push(
          `"${pr.presetLabel}",${demandMin},${latestBenchmarkReport.saturationThroughputPerMin.toFixed(2)},${capPct},"${c.label}",${c.wait.mean.toFixed(3)},${c.wait.sd.toFixed(3)},${pr.bestFixedWait.toFixed(3)},${diffVal},${ciLow},${ciHigh},${wins},${losses},${ties},${c.tp.mean.toFixed(2)},${c.tp.sd.toFixed(2)},${c.q.mean.toFixed(3)},${c.q.sd.toFixed(3)}`
        );
      }
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "traffic_controller_all_presets_benchmark.csv";
    a.click();
    URL.revokeObjectURL(url);
    showToast("CSV exported");
  });

  document.getElementById("btnCopySummary").addEventListener("click", () => {
    if (!latestBenchmarkReport || !latestBenchmarkReport.presetReports.length) {
      showToast("Run benchmark first to copy summary");
      return;
    }
    const sections = latestBenchmarkReport.presetReports.map((pr) => {
      const header = `[${pr.presetLabel}] ${formatDemandVsCapacity(pr.rates)} | Best Fixed: ${pr.bestFixedWait.toFixed(2)}s | AI Paired 95% CI vs Best Fixed: ${pr.aiPaired.meanDiff >= 0 ? "+" : ""}${pr.aiPaired.meanDiff.toFixed(2)}s (${pr.aiPaired.low.toFixed(2)} to ${pr.aiPaired.high.toFixed(2)}) | W/L/T: ${pr.aiPaired.wins}/${pr.aiPaired.losses}/${pr.aiPaired.ties}`;
      const ctrlLines = pr.controllers.map(
        (c) =>
          `  - ${c.label}: Wait ${c.wait.mean.toFixed(2)} ± ${c.wait.sd.toFixed(2)}s | Throughput ${c.tp.mean.toFixed(1)} ± ${c.tp.sd.toFixed(1)} veh/min | Queue ${c.q.mean.toFixed(2)} ± ${c.q.sd.toFixed(2)} veh`
      );
      return [header, ...ctrlLines].join("\n");
    });

    const text = sections.join("\n\n");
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
    if (!isRunning) {
      rafId = null;
      return;
    }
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

    rafId = requestAnimationFrame(animationLoop);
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