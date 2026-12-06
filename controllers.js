const TRAINING_SEEDS = [
  101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
  111, 112, 113, 114, 115, 116, 117, 118, 119, 120
];

const UNSEEN_BENCHMARK_SEEDS = [
  9001, 9002, 9003, 9004, 9005, 9006, 9007, 9008,
  9009, 9010, 9011, 9012, 9013, 9014, 9015, 9016,
  9017, 9018, 9019, 9020, 9021, 9022, 9023, 9024
];

const HELD_OUT_TEST_PROFILES = [
  { name: "Held-Out Asymmetric Surge", rates: { N: 0.42, S: 0.06, E: 0.30, W: 0.06 } },
  { name: "Held-Out Cross-Shift", rates: { N: 0.10, S: 0.36, E: 0.12, W: 0.34 } }
];

class SeededRandom {
  constructor(seed) {
    this.seed = seed >>> 0;
  }

  next() {
    let t = (this.seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

class FixedTimeController {
  constructor(greenDuration = 20) {
    this.name = `Fixed-Time (${greenDuration}s)`;
    this.greenDuration = greenDuration;
  }

  reset() {}

  decide(state) {
    if (state.phaseElapsed >= this.greenDuration) {
      return 1;
    }
    return 0;
  }
}

class AdaptiveController {
  constructor(minGreen = 8, maxGreen = 42, minSwitchInterval = 6) {
    this.name = "Adaptive";
    this.minGreen = minGreen;
    this.maxGreen = maxGreen;
    this.minSwitchInterval = minSwitchInterval;
    this.timeSinceLastSwitch = minSwitchInterval;
  }

  reset() {
    this.timeSinceLastSwitch = this.minSwitchInterval;
  }

  decide(state) {
    this.timeSinceLastSwitch += 1.0;

    if (state.phaseElapsed < this.minGreen) {
      return 0;
    }
    if (state.phaseElapsed >= this.maxGreen) {
      this.timeSinceLastSwitch = 0;
      return 1;
    }
    if (this.timeSinceLastSwitch < this.minSwitchInterval) {
      return 0;
    }

    const greenQueue =
      state.activePhase === 0 ? state.queues.N + state.queues.S : state.queues.E + state.queues.W;
    const waitingQueue =
      state.activePhase === 0 ? state.queues.E + state.queues.W : state.queues.N + state.queues.S;
    const waitingWait =
      state.activePhase === 0
        ? Math.min(40, state.waits.E + state.waits.W)
        : Math.min(40, state.waits.N + state.waits.S);

    if (greenQueue === 0 && (waitingQueue > 0 || waitingWait >= 8)) {
      this.timeSinceLastSwitch = 0;
      return 1;
    }

    if (greenQueue <= 2 && waitingQueue >= greenQueue + 2) {
      this.timeSinceLastSwitch = 0;
      return 1;
    }

    if (state.phaseElapsed >= this.minGreen + 6 && waitingQueue >= greenQueue * 1.5 + 3) {
      this.timeSinceLastSwitch = 0;
      return 1;
    }

    return 0;
  }
}

class QLearningController {
  constructor(options = {}) {
    this.name = "AI (Q-Learning)";
    this.initialAlpha = options.initialAlpha || 0.28;
    this.minAlpha = options.minAlpha || 0.03;
    this.alpha = this.initialAlpha;
    this.gamma = options.gamma || 0.96;
    this.initialEpsilon = options.initialEpsilon !== undefined ? options.initialEpsilon : 0.85;
    this.minEpsilon = options.minEpsilon !== undefined ? options.minEpsilon : 0.02;
    this.epsilon = 0;
    this.switchPenalty = options.switchPenalty !== undefined ? options.switchPenalty : 3.2;
    this.minGreen = 8;
    this.maxGreen = 45;
    this.neutralAction = 0;
    this.storageKey = "ai_traffic_qtable_v4";

    this.qTable = {};
    this.exploreRng = null;
    this.lastStateKey = null;
    this.lastAction = null;
    this.intervalPenaltySum = 0;
    this.intervalDuration = 0;

    this.isTraining = false;
    this.episodesTrained = 0;
    this.rewardHistory = [];
    this.seenTrainingStates = {};
    this.unseenEncounters = 0;
    this.totalEvaluatedDecisions = 0;

    this.loadFromStorage();
  }

  reset() {
    this.lastStateKey = null;
    this.lastAction = null;
    this.intervalPenaltySum = 0;
    this.intervalDuration = 0;
  }

  resetEvaluationCounters() {
    this.unseenEncounters = 0;
    this.totalEvaluatedDecisions = 0;
    this.reset();
  }

  bucketQueue(q) {
    if (q <= 0) return 0;
    if (q <= 2) return 1;
    if (q <= 5) return 2;
    if (q <= 9) return 3;
    if (q <= 15) return 4;
    return 5;
  }

  bucketDemandAdvantage(diff) {
    if (diff < -3) return 0;
    if (diff < 0) return 1;
    if (diff <= 1) return 2;
    if (diff <= 5) return 3;
    return 4;
  }

  bucketElapsedGreen(elapsed) {
    if (elapsed < 8) return 0;
    if (elapsed < 16) return 1;
    if (elapsed < 26) return 2;
    if (elapsed < 36) return 3;
    return 4;
  }

  bucketWaitingSideTime(waitSec) {
    if (waitSec < 6) return 0;
    if (waitSec < 18) return 1;
    if (waitSec < 36) return 2;
    return 3;
  }

  getStateKey(state) {
    const greenPairQueue =
      state.activePhase === 0 ? state.queues.N + state.queues.S : state.queues.E + state.queues.W;
    const waitingPairQueue =
      state.activePhase === 0 ? state.queues.E + state.queues.W : state.queues.N + state.queues.S;
    const waitingPairWait =
      state.activePhase === 0
        ? (state.waits ? state.waits.E + state.waits.W : 0)
        : (state.waits ? state.waits.N + state.waits.S : 0);

    const greenBucket = this.bucketQueue(greenPairQueue);
    const waitBucket = this.bucketQueue(waitingPairQueue);
    const advBucket = this.bucketDemandAdvantage(waitingPairQueue - greenPairQueue);
    const elapsedBucket = this.bucketElapsedGreen(state.phaseElapsed);
    const waitTimeBucket = this.bucketWaitingSideTime(waitingPairWait);
    return `${greenBucket}_${waitBucket}_${advBucket}_${elapsedBucket}_${waitTimeBucket}_${state.activePhase}`;
  }

  ensureState(key) {
    if (!this.qTable[key]) {
      this.qTable[key] = [0, 0];
    }
  }

  recordIntervalStep(state, dt) {
    if (!this.isTraining) return;
    if (this.lastStateKey === null || this.lastAction === null) return;
    const totalQueue = state.queues.N + state.queues.S + state.queues.E + state.queues.W;
    const boundedWait = Math.min(120, state.waits.N + state.waits.S + state.waits.E + state.waits.W);
    const ratePenalty = totalQueue + 0.15 * boundedWait;
    this.intervalPenaltySum += ratePenalty * dt;
    this.intervalDuration += dt;
  }

  computeIntervalReward(switched) {
    const elapsed = Math.max(0.05, this.intervalDuration);
    const avgRatePenalty = this.intervalPenaltySum / elapsed;
    const switchCost = switched ? this.switchPenalty : 0;
    const discount = Math.pow(this.gamma, elapsed);
    const rawReward = -((avgRatePenalty * 0.22) + switchCost) * discount;
    return Math.max(-40, Math.min(0, rawReward));
  }

  updateQ(reward, nextStateKey) {
    if (!this.isTraining) return;
    if (this.lastStateKey === null || this.lastAction === null) return;
    this.ensureState(this.lastStateKey);
    this.ensureState(nextStateKey);
    const currentQ = this.qTable[this.lastStateKey][this.lastAction];
    const maxNextQ = Math.max(this.qTable[nextStateKey][0], this.qTable[nextStateKey][1]);
    this.qTable[this.lastStateKey][this.lastAction] =
      currentQ + this.alpha * (reward + this.gamma * maxNextQ - currentQ);
  }

  applyDecay(episodeIndex, totalEpisodes) {
    const denom = Math.max(1, totalEpisodes - 1);
    const progress = Math.min(1, Math.max(0, episodeIndex / denom));
    this.alpha = this.initialAlpha - (this.initialAlpha - this.minAlpha) * progress;
    this.epsilon = this.initialEpsilon - (this.initialEpsilon - this.minEpsilon) * progress;
  }

  decide(state) {
    if (state.phaseElapsed < this.minGreen) {
      return 0;
    }

    const stateKey = this.getStateKey(state);
    const wasKnownState = Boolean(this.qTable[stateKey]);
    this.ensureState(stateKey);

    if (this.isTraining) {
      if (this.lastStateKey !== null && this.lastAction !== null) {
        const reward = this.computeIntervalReward(this.lastAction === 1);
        this.updateQ(reward, stateKey);
        this.intervalPenaltySum = 0;
        this.intervalDuration = 0;
      }
      this.seenTrainingStates[stateKey] = true;
    } else {
      this.totalEvaluatedDecisions += 1;
      if (!wasKnownState) {
        this.unseenEncounters += 1;
      }
    }

    let action = this.neutralAction;
    if (state.phaseElapsed >= this.maxGreen) {
      action = 1;
    } else if (this.isTraining && this.exploreRng && this.exploreRng.next() < this.epsilon) {
      action = this.exploreRng.next() < 0.5 ? 0 : 1;
    } else {
      const qVals = this.qTable[stateKey];
      if (!wasKnownState || qVals[0] === qVals[1]) {
        action = this.neutralAction;
      } else {
        action = qVals[1] > qVals[0] ? 1 : 0;
      }
    }

    this.lastStateKey = stateKey;
    this.lastAction = action;
    return action;
  }

  copyLearnedFrom(sourceAgent) {
    this.qTable = JSON.parse(JSON.stringify(sourceAgent.qTable));
    this.seenTrainingStates = Object.assign({}, sourceAgent.seenTrainingStates);
    this.episodesTrained = sourceAgent.episodesTrained;
    this.rewardHistory = sourceAgent.rewardHistory.slice(-600);
    this.alpha = sourceAgent.alpha;
    this.epsilon = 0;
    this.exploreRng = null;
    this.isTraining = false;
    this.resetEvaluationCounters();
  }

  getVisitedStateCount() {
    return Object.keys(this.qTable).length;
  }

  getUnseenRatePct() {
    if (this.totalEvaluatedDecisions === 0) return 0;
    return (this.unseenEncounters / this.totalEvaluatedDecisions) * 100;
  }

  saveToStorage() {
    try {
      const payload = {
        qTable: this.qTable,
        seenTrainingStates: this.seenTrainingStates,
        episodesTrained: this.episodesTrained,
        rewardHistory: this.rewardHistory
      };
      localStorage.setItem(this.storageKey, JSON.stringify(payload));
    } catch (e) {}
  }

  loadFromStorage() {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.qTable) {
          this.qTable = parsed.qTable;
          this.seenTrainingStates = parsed.seenTrainingStates || {};
          this.episodesTrained = parsed.episodesTrained || 0;
          this.rewardHistory = parsed.rewardHistory || [];
          return true;
        }
      }
    } catch (e) {}
    return false;
  }

  clearStorage() {
    this.qTable = {};
    this.seenTrainingStates = {};
    this.episodesTrained = 0;
    this.rewardHistory = [];
    this.unseenEncounters = 0;
    this.totalEvaluatedDecisions = 0;
    this.reset();
    try {
      localStorage.removeItem(this.storageKey);
    } catch (e) {}
  }
}

class AITrainer {
  constructor(liveAgent, simulationFactory, presetProvider = null) {
    this.liveAgent = liveAgent;
    this.simulationFactory = simulationFactory;
    this.presetProvider = presetProvider;
    this.running = false;
    this.cancelRequested = false;
  }

  cancel() {
    this.cancelRequested = true;
  }

  buildVariedRates(baseRates, episodeIndex, rng) {
    const presetMap = this.presetProvider ? this.presetProvider() : null;
    const trainingProfiles = [];

    if (presetMap) {
      for (const key of Object.keys(presetMap)) {
        if (key !== "uneven") {
          trainingProfiles.push(presetMap[key]);
        }
      }
    }

    if (trainingProfiles.length === 0) {
      trainingProfiles.push(
        { N: 0.08, S: 0.08, E: 0.08, W: 0.08 },
        { N: 0.16, S: 0.16, E: 0.16, W: 0.16 },
        { N: 0.22, S: 0.22, E: 0.22, W: 0.22 },
        { N: 0.30, S: 0.28, E: 0.08, W: 0.08 },
        { N: 0.08, S: 0.08, E: 0.30, W: 0.28 }
      );
    }

    if (episodeIndex % 3 === 2) {
      return {
        N: Number(Math.max(0.05, Math.min(0.85, baseRates.N * (0.65 + rng.next() * 0.7))).toFixed(2)),
        S: Number(Math.max(0.05, Math.min(0.85, baseRates.S * (0.65 + rng.next() * 0.7))).toFixed(2)),
        E: Number(Math.max(0.05, Math.min(0.85, baseRates.E * (0.65 + rng.next() * 0.7))).toFixed(2)),
        W: Number(Math.max(0.05, Math.min(0.85, baseRates.W * (0.65 + rng.next() * 0.7))).toFixed(2))
      };
    }

    return trainingProfiles[episodeIndex % trainingProfiles.length];
  }

  train(totalEpisodes, baseArrivalRates, onProgress, onComplete, onCancel) {
    if (this.running) return;
    this.running = true;
    this.cancelRequested = false;

    const candidateAgent = new QLearningController();
    candidateAgent.qTable = JSON.parse(JSON.stringify(this.liveAgent.qTable));
    candidateAgent.seenTrainingStates = Object.assign({}, this.liveAgent.seenTrainingStates);
    candidateAgent.episodesTrained = this.liveAgent.episodesTrained;
    candidateAgent.rewardHistory = this.liveAgent.rewardHistory.slice(-600);
    candidateAgent.isTraining = true;

    let currentEp = 0;
    const batchSize = 4;
    const episodeDuration = 120;
    const dt = 0.05;
    const totalSteps = Math.floor(episodeDuration / dt);

    const runBatch = () => {
      if (this.cancelRequested) {
        candidateAgent.isTraining = false;
        candidateAgent.exploreRng = null;
        this.running = false;
        if (onCancel) onCancel(currentEp, totalEpisodes);
        return;
      }

      const targetEp = Math.min(currentEp + batchSize, totalEpisodes);
      for (; currentEp < targetEp; currentEp++) {
        candidateAgent.applyDecay(currentEp, totalEpisodes);

        const seedBase = TRAINING_SEEDS[currentEp % TRAINING_SEEDS.length];
        const arrivalSeed = seedBase + Math.floor(currentEp / TRAINING_SEEDS.length) * 1000;
        const arrivalRng = new SeededRandom(arrivalSeed);
        const exploreRng = new SeededRandom(50000 + currentEp * 73);
        const profileRng = new SeededRandom(80000 + currentEp * 29);

        candidateAgent.exploreRng = exploreRng;
        const epRates = this.buildVariedRates(baseArrivalRates, currentEp, profileRng);
        const sim = this.simulationFactory(arrivalRng);
        sim.setArrivalRates(epRates);
        sim.setController(candidateAgent);
        candidateAgent.reset();

        let rewardSamplesSum = 0;
        let rewardSamplesCount = 0;

        for (let s = 0; s < totalSteps; s++) {
          sim.step(dt);
          if (candidateAgent.lastStateKey !== null) {
            candidateAgent.recordIntervalStep(sim.getControllerState(), dt);
          }
          if (s > 0 && s % 20 === 0) {
            const st = sim.getControllerState();
            const q = st.queues.N + st.queues.S + st.queues.E + st.queues.W;
            const w = Math.min(120, st.waits.N + st.waits.S + st.waits.E + st.waits.W);
            rewardSamplesSum += -(q * 0.22 + w * 0.033);
            rewardSamplesCount++;
          }
        }

        const avgReward = rewardSamplesCount > 0 ? rewardSamplesSum / rewardSamplesCount : 0;
        candidateAgent.episodesTrained += 1;
        candidateAgent.rewardHistory.push({
          episode: candidateAgent.episodesTrained,
          reward: Number(avgReward.toFixed(2))
        });
        if (candidateAgent.rewardHistory.length > 600) {
          candidateAgent.rewardHistory.shift();
        }
      }

      if (onProgress) {
        onProgress(currentEp, totalEpisodes, candidateAgent.rewardHistory);
      }

      if (currentEp < totalEpisodes) {
        setTimeout(runBatch, 5);
      } else {
        candidateAgent.isTraining = false;
        candidateAgent.epsilon = 0;
        candidateAgent.exploreRng = null;
        this.liveAgent.copyLearnedFrom(candidateAgent);
        this.liveAgent.saveToStorage();
        this.running = false;
        if (onComplete) {
          onComplete(this.liveAgent.episodesTrained, this.liveAgent.rewardHistory);
        }
      }
    };

    setTimeout(runBatch, 5);
  }
}