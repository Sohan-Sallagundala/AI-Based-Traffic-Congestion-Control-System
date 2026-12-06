const VEHICLE_SPECS = {
  bike: { label: "Two-Wheeler", length: 16, width: 7, maxSpeed: 68, accel: 48, decel: 95, color: "#38bdf8", weight: 0.38 },
  auto: { label: "Auto-Rickshaw", length: 22, width: 11, maxSpeed: 54, accel: 38, decel: 85, color: "#facc15", weight: 0.24 },
  car: { label: "Car", length: 28, width: 13, maxSpeed: 64, accel: 42, decel: 90, color: "#a78bfa", weight: 0.28 },
  bus: { label: "Bus", length: 44, width: 15, maxSpeed: 46, accel: 26, decel: 70, color: "#fb923c", weight: 0.10 },
  ambulance: { label: "Ambulance", length: 32, width: 14, maxSpeed: 82, accel: 58, decel: 105, color: "#ef4444", weight: 0 }
};

class Vehicle {
  constructor(id, direction, type, laneOffset, initialWait = 0) {
    this.id = id;
    this.direction = direction;
    this.type = type;
    const spec = VEHICLE_SPECS[type];
    this.length = spec.length;
    this.width = spec.width;
    this.maxSpeed = spec.maxSpeed;
    this.accel = spec.accel;
    this.decel = spec.decel;
    this.color = spec.color;
    this.isEmergency = type === "ambulance";
    this.laneOffset = laneOffset;
    this.speed = spec.maxSpeed * 0.75;
    this.waitingTime = initialWait;
    this.passedIntersection = false;
    this.distance = -360;
  }
}

class TrafficSimulation {
  constructor(canvas, arrivalRng = null) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext("2d") : null;
    this.arrivalRng = arrivalRng;
    this.size = 720;
    this.center = 360;
    this.roadHalfWidth = 68;
    this.stopLineDist = 76;

    this.arrivalRates = { N: 0.20, S: 0.20, E: 0.20, W: 0.20 };
    this.controller = null;

    this.yellowDuration = 2.5;
    this.allRedDuration = 1.5;
    this.decisionInterval = 1.0;
    this.ambulanceStatusMsg = "Ambulance Dispatch: Standby (0 active/queued)";

    this.reset();
  }

  randArrival() {
    return this.arrivalRng ? this.arrivalRng.next() : Math.random();
  }

  setController(controller) {
    this.controller = controller;
    if (this.controller && this.controller.reset) {
      this.controller.reset();
    }
  }

  setArrivalRates(rates) {
    this.arrivalRates = {
      N: Number(rates.N),
      S: Number(rates.S),
      E: Number(rates.E),
      W: Number(rates.W)
    };
  }

  reset() {
    this.vehicles = { N: [], S: [], E: [], W: [] };
    this.pendingQueue = { N: [], S: [], E: [], W: [] };
    this.arrivalLog = [];
    this.placementLog = [];
    this.arrivalTrace = [];
    this.nextVehicleId = 1;
    this.simTime = 0;
    this.decisionTimer = 0;

    this.activePhase = 0;
    this.signalState = "GREEN";
    this.phaseElapsed = 0;
    this.transitionTimer = 0;
    this.nextPhase = 1;

    this.emergencyQueue = [];
    this.emergencyTargetPhase = null;
    this.ambulanceStatusMsg = "Ambulance Dispatch: Standby (0 active/queued)";

    this.vehiclesPassed = 0;
    this.completedWaitSum = 0;
    this.completedCount = 0;
    this.queueSamples = [];

    if (this.controller && this.controller.reset) {
      this.controller.reset();
    }
  }

  pickVehicleTypeFromRng() {
    const r = this.randArrival();
    if (r < 0.38) return "bike";
    if (r < 0.62) return "auto";
    if (r < 0.90) return "car";
    return "bus";
  }

  canPlaceAtEntry(dir, type, laneOffset) {
    const list = this.vehicles[dir];
    const spec = VEHICLE_SPECS[type];
    const spawnDist = -355;

    for (let i = 0; i < list.length; i++) {
      const other = list[i];
      if (Math.abs(other.laneOffset - laneOffset) < (other.width + spec.width) * 0.5 + 3) {
        const gap = other.distance - other.length / 2 - (spawnDist + spec.length / 2);
        if (gap < 18) {
          return false;
        }
      }
    }
    return true;
  }

  createAndInsertVehicle(dir, type, laneOffset, initialWait = 0, customId = null) {
    const v = new Vehicle(customId || this.nextVehicleId++, dir, type, laneOffset, initialWait);
    v.distance = -355;
    this.vehicles[dir].push(v);
    return v;
  }

  recordArrivalEvent(dir, type, preferredLane) {
    const tStr = this.simTime.toFixed(2);
    this.arrivalLog.push({
      time: Number(tStr),
      road: dir,
      vehicleType: type,
      preferredLane
    });
    this.arrivalTrace.push(`${tStr}:${dir}:${type}:${preferredLane}`);
  }

  placeVehicleWithoutRng(dir, type, preferredLane) {
    const id = this.nextVehicleId++;
    const laneOptions = type === "bike" ? [18, 44] : [22, 46];

    if (this.canPlaceAtEntry(dir, type, preferredLane)) {
      this.createAndInsertVehicle(dir, type, preferredLane, 0, id);
      this.placementLog.push(`${this.simTime.toFixed(2)}:${id}:${dir}:${type}:${preferredLane}`);
      return true;
    }

    const altLane = laneOptions[preferredLane === laneOptions[0] ? 1 : 0];
    if (this.canPlaceAtEntry(dir, type, altLane)) {
      this.createAndInsertVehicle(dir, type, altLane, 0, id);
      this.placementLog.push(`${this.simTime.toFixed(2)}:${id}:${dir}:${type}:${altLane}`);
      return true;
    }

    this.pendingQueue[dir].push({
      id,
      direction: dir,
      type,
      preferredLane,
      waitTime: 0
    });
    this.placementLog.push(`${this.simTime.toFixed(2)}:${id}:${dir}:${type}:P`);
    return false;
  }

  spawnVehicle(dir, forcedType = null) {
    const type = forcedType || this.pickVehicleTypeFromRng();
    const laneOptions = type === "bike" ? [18, 44] : [22, 46];
    const preferredLane = laneOptions[this.randArrival() < 0.5 ? 0 : 1];
    this.recordArrivalEvent(dir, type, preferredLane);
    return this.placeVehicleWithoutRng(dir, type, preferredLane);
  }

  releasePendingVehicles(dt) {
    const dirs = ["N", "S", "E", "W"];
    for (const dir of dirs) {
      const pList = this.pendingQueue[dir];
      const remaining = [];
      for (let i = 0; i < pList.length; i++) {
        const item = pList[i];
        item.waitTime += dt;
        const laneOptions = item.type === "bike" ? [18, 44] : [22, 46];
        const chosenLane = this.canPlaceAtEntry(dir, item.type, item.preferredLane)
          ? item.preferredLane
          : this.canPlaceAtEntry(dir, item.type, laneOptions[0])
          ? laneOptions[0]
          : this.canPlaceAtEntry(dir, item.type, laneOptions[1])
          ? laneOptions[1]
          : null;

        if (chosenLane !== null) {
          this.createAndInsertVehicle(dir, item.type, chosenLane, item.waitTime, item.id);
          this.placementLog.push(`${this.simTime.toFixed(2)}:${item.id}:${dir}:${item.type}:R:${chosenLane}`);
        } else {
          remaining.push(item);
        }
      }
      this.pendingQueue[dir] = remaining;
    }
  }

  spawnAmbulance() {
    const dirs = ["N", "S", "E", "W"];
    let bestDir = dirs[0];
    let maxQ = -1;
    for (const d of dirs) {
      const q = this.getQueueCount(d);
      if (q > maxQ) {
        maxQ = q;
        bestDir = d;
      }
    }

    const id = this.nextVehicleId++;
    const laneOffset = 22;
    this.emergencyQueue.push({ id, dir: bestDir });

    if (this.canPlaceAtEntry(bestDir, "ambulance", laneOffset)) {
      this.createAndInsertVehicle(bestDir, "ambulance", laneOffset, 0, id);
      this.syncEmergencyQueue();
      return true;
    }

    this.pendingQueue[bestDir].push({
      id,
      direction: bestDir,
      type: "ambulance",
      preferredLane: laneOffset,
      waitTime: 0
    });
    this.syncEmergencyQueue();
    return false;
  }

  syncEmergencyQueue() {
    this.emergencyQueue = this.emergencyQueue.filter((entry) => {
      const activeList = this.vehicles[entry.dir] || [];
      const activeMatch = activeList.find((v) => v.id === entry.id && !v.passedIntersection);
      if (activeMatch) return true;
      const pendingList = this.pendingQueue[entry.dir] || [];
      return pendingList.some((p) => p.id === entry.id);
    });

    if (this.emergencyQueue.length === 0) {
      this.emergencyTargetPhase = null;
      this.ambulanceStatusMsg = "Ambulance Dispatch: Standby (0 active/queued)";
      return;
    }

    const head = this.emergencyQueue[0];
    this.emergencyTargetPhase = head.dir === "N" || head.dir === "S" ? 0 : 1;
    const orderStr = this.emergencyQueue.map((e) => `#${e.id}@${e.dir}`).join(" -> ");
    this.ambulanceStatusMsg = `Serving Ambulance #${head.id} (${head.dir}) | Queue: ${orderStr}`;
  }

  isIntersectionClearForSwitch() {
    const dirs = ["N", "S", "E", "W"];
    const boxHalf = this.roadHalfWidth + 8;
    for (const dir of dirs) {
      for (const v of this.vehicles[dir]) {
        const front = v.distance + v.length / 2;
        const rear = v.distance - v.length / 2;
        if (front > -boxHalf && rear < boxHalf) {
          return false;
        }
      }
    }
    return true;
  }

  initiatePhaseSwitch(targetPhase) {
    if (this.signalState !== "GREEN") return;
    if (targetPhase === this.activePhase) return;
    this.nextPhase = targetPhase;
    this.signalState = "YELLOW";
    this.transitionTimer = this.yellowDuration;
  }

  updateSignals(dt) {
    this.syncEmergencyQueue();

    if (this.signalState === "GREEN") {
      this.phaseElapsed += dt;
      this.decisionTimer += dt;

      if (this.emergencyTargetPhase !== null) {
        if (this.emergencyTargetPhase !== this.activePhase && this.phaseElapsed >= 2.0) {
          this.initiatePhaseSwitch(this.emergencyTargetPhase);
        }
        return;
      }

      if (this.decisionTimer >= this.decisionInterval) {
        this.decisionTimer = 0;
        if (this.controller) {
          const state = this.getControllerState();
          const action = this.controller.decide(state);
          if (action === 1) {
            this.initiatePhaseSwitch(this.activePhase === 0 ? 1 : 0);
          }
        }
      }
    } else if (this.signalState === "YELLOW") {
      this.transitionTimer -= dt;
      if (this.transitionTimer <= 0) {
        this.signalState = "ALL_RED";
        this.transitionTimer = this.allRedDuration;
      }
    } else if (this.signalState === "ALL_RED") {
      this.transitionTimer -= dt;
      if (this.transitionTimer <= 0 && this.isIntersectionClearForSwitch()) {
        this.activePhase = this.nextPhase;
        this.signalState = "GREEN";
        this.phaseElapsed = 0;
        this.decisionTimer = 0;
      }
    }
  }

  isGreenFor(dir) {
    if (this.signalState !== "GREEN") return false;
    if (dir === "N" || dir === "S") return this.activePhase === 0;
    return this.activePhase === 1;
  }

  updateVehicles(dt) {
    const dirs = ["N", "S", "E", "W"];
    const stopPos = -this.stopLineDist;
    const minGap = 11;

    for (const dir of dirs) {
      const list = this.vehicles[dir];
      list.sort((a, b) => b.distance - a.distance);
      const green = this.isGreenFor(dir);
      const isYellowForDir =
        this.signalState === "YELLOW" &&
        ((this.activePhase === 0 && (dir === "N" || dir === "S")) ||
          (this.activePhase === 1 && (dir === "E" || dir === "W")));

      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        const frontBumper = v.distance + v.length / 2;
        let targetSpeed = v.maxSpeed;

        let leader = null;
        let leaderGap = Infinity;
        for (let j = i - 1; j >= 0; j--) {
          const ahead = list[j];
          if (Math.abs(ahead.laneOffset - v.laneOffset) < (ahead.width + v.width) * 0.5 + 3) {
            leader = ahead;
            leaderGap = ahead.distance - ahead.length / 2 - frontBumper;
            break;
          }
        }

        if (leader) {
          if (leaderGap <= minGap) {
            targetSpeed = 0;
          } else if (leaderGap < 80) {
            const safeApproachSpeed = Math.sqrt(Math.max(0, 2 * v.decel * (leaderGap - minGap))) + leader.speed * 0.5;
            targetSpeed = Math.min(targetSpeed, safeApproachSpeed);
          }
        }

        if (!v.passedIntersection && frontBumper <= stopPos + 2) {
          const distToStop = Math.max(0, stopPos - frontBumper);
          const minStoppingDist = (v.speed * v.speed) / (2 * v.decel);

          if (!green) {
            if (isYellowForDir && distToStop < minStoppingDist + 4) {
              targetSpeed = v.maxSpeed;
            } else if (distToStop <= 1.5) {
              targetSpeed = 0;
            } else {
              const brakeSpeed = Math.sqrt(2 * v.decel * Math.max(0, distToStop - 1.0));
              targetSpeed = Math.min(targetSpeed, brakeSpeed);
            }
          }
        }

        const maxAccelDelta = v.accel * dt;
        const maxDecelDelta = v.decel * dt;
        if (targetSpeed > v.speed) {
          v.speed = Math.min(targetSpeed, v.speed + maxAccelDelta);
        } else if (targetSpeed < v.speed) {
          v.speed = Math.max(targetSpeed, v.speed - maxDecelDelta);
        }
        v.speed = Math.max(0, v.speed);

        let nextDist = v.distance + v.speed * dt;
        if (nextDist < v.distance) {
          nextDist = v.distance;
        }

        const mustStopAtLine =
          !v.passedIntersection &&
          !green &&
          frontBumper <= stopPos + 2 &&
          !(isYellowForDir && stopPos - frontBumper < (v.speed * v.speed) / (2 * v.decel) + 4);

        if (mustStopAtLine && nextDist + v.length / 2 > stopPos) {
          nextDist = Math.max(v.distance, stopPos - v.length / 2);
          v.speed = 0;
        }

        if (leader) {
          const maxAllowedCenter = leader.distance - leader.length / 2 - minGap - v.length / 2;
          if (nextDist > maxAllowedCenter) {
            nextDist = Math.max(v.distance, maxAllowedCenter);
            if (nextDist <= v.distance + 0.001) {
              v.speed = 0;
            } else {
              v.speed = Math.min(v.speed, leader.speed);
            }
          }
        }

        v.distance = Math.max(v.distance, nextDist);

        if (!v.passedIntersection && v.distance - v.length / 2 > stopPos + 8) {
          v.passedIntersection = true;
          this.vehiclesPassed += 1;
          this.completedWaitSum += v.waitingTime;
          this.completedCount += 1;
        }

        if (!v.passedIntersection && v.speed < 4) {
          v.waitingTime += dt;
        }
      }

      this.vehicles[dir] = list.filter((v) => v.distance - v.length / 2 < 390);
    }
  }

  step(dt) {
    this.simTime += dt;
    this.releasePendingVehicles(dt);

    const dirs = ["N", "S", "E", "W"];
    for (const d of dirs) {
      const rate = this.arrivalRates[d];
      const prob = 1 - Math.exp(-rate * dt);
      const uArr = this.randArrival();
      const type = this.pickVehicleTypeFromRng();
      const laneOptions = type === "bike" ? [18, 44] : [22, 46];
      const preferredLane = laneOptions[this.randArrival() < 0.5 ? 0 : 1];

      if (uArr < prob) {
        this.recordArrivalEvent(d, type, preferredLane);
        this.placeVehicleWithoutRng(d, type, preferredLane);
      }
    }

    this.updateSignals(dt);
    this.updateVehicles(dt);

    if (Math.floor(this.simTime * 2) > this.queueSamples.length) {
      const q = this.getQueueLengths();
      this.queueSamples.push((q.N + q.S + q.E + q.W) / 4);
    }
  }

  getArrivalSignature() {
    return this.arrivalTrace.join("|");
  }

  measureSaturationThroughput(greenDuration = 20, warmupSec = 60, measureSec = 240, seed = 4242) {
    const dt = 0.05;
    const rng = typeof SeededRandom === "function" ? new SeededRandom(seed) : null;
    const satSim = new TrafficSimulation(null, rng);
    satSim.setArrivalRates({ N: 2.0, S: 2.0, E: 2.0, W: 2.0 });
    if (typeof FixedTimeController === "function") {
      satSim.setController(new FixedTimeController(greenDuration));
    }

    const warmupSteps = Math.floor(warmupSec / dt);
    for (let i = 0; i < warmupSteps; i++) {
      satSim.step(dt);
    }

    satSim.vehiclesPassed = 0;
    const startTime = satSim.simTime;
    const measureSteps = Math.floor(measureSec / dt);
    for (let i = 0; i < measureSteps; i++) {
      satSim.step(dt);
    }

    const elapsedMinutes = Math.max(1 / 60, (satSim.simTime - startTime) / 60);
    return Number((satSim.vehiclesPassed / elapsedMinutes).toFixed(2));
  }

  getQueueCount(dir) {
    let count = this.pendingQueue[dir].length;
    const list = this.vehicles[dir];
    for (let i = 0; i < list.length; i++) {
      if (!list[i].passedIntersection && list[i].speed < 6) {
        count++;
      }
    }
    return count;
  }

  getDirectionWait(dir) {
    let wait = 0;
    for (let i = 0; i < this.pendingQueue[dir].length; i++) {
      wait += this.pendingQueue[dir][i].waitTime;
    }
    const list = this.vehicles[dir];
    for (let i = 0; i < list.length; i++) {
      if (!list[i].passedIntersection) {
        wait += list[i].waitingTime;
      }
    }
    return wait;
  }

  getQueueLengths() {
    return {
      N: this.getQueueCount("N"),
      S: this.getQueueCount("S"),
      E: this.getQueueCount("E"),
      W: this.getQueueCount("W")
    };
  }

  getControllerState() {
    return {
      queues: this.getQueueLengths(),
      waits: {
        N: this.getDirectionWait("N"),
        S: this.getDirectionWait("S"),
        E: this.getDirectionWait("E"),
        W: this.getDirectionWait("W")
      },
      activePhase: this.activePhase,
      phaseElapsed: this.phaseElapsed
    };
  }

  getMetrics() {
    const queues = this.getQueueLengths();
    let activeWaitSum = 0;
    let activeCount = 0;
    for (const d of ["N", "S", "E", "W"]) {
      for (const p of this.pendingQueue[d]) {
        activeWaitSum += p.waitTime;
        activeCount++;
      }
      for (const v of this.vehicles[d]) {
        if (!v.passedIntersection) {
          activeWaitSum += v.waitingTime;
          activeCount++;
        }
      }
    }
    const totalMeasured = this.completedCount + activeCount;
    const avgWait = totalMeasured > 0 ? (this.completedWaitSum + activeWaitSum) / totalMeasured : 0;
    const throughputPerMin = this.simTime > 1 ? (this.vehiclesPassed / this.simTime) * 60 : 0;
    const avgQueue =
      this.queueSamples.length > 0
        ? this.queueSamples.reduce((a, b) => a + b, 0) / this.queueSamples.length
        : 0;

    let phaseLabel = "";
    let countdownText = "";
    let progressRatio = 0;

    if (this.signalState === "GREEN") {
      phaseLabel = this.activePhase === 0 ? "NS GREEN" : "EW GREEN";
      if (this.emergencyTargetPhase !== null) {
        phaseLabel += " (PRIORITY)";
        countdownText = `Elapsed: ${this.phaseElapsed.toFixed(1)}s (Emergency)`;
        progressRatio = 1;
      } else if (this.controller && typeof this.controller.greenDuration === "number") {
        const dur = this.controller.greenDuration;
        const rem = Math.max(0, dur - this.phaseElapsed);
        countdownText = `Remaining: ${rem.toFixed(1)}s / ${dur.toFixed(0)}s`;
        progressRatio = Math.min(1, Math.max(0, this.phaseElapsed / dur));
      } else if (this.controller && typeof this.controller.maxGreen === "number") {
        const maxG = this.controller.maxGreen;
        countdownText = `Elapsed: ${this.phaseElapsed.toFixed(1)}s / Max ${maxG.toFixed(0)}s`;
        progressRatio = Math.min(1, Math.max(0, this.phaseElapsed / maxG));
      } else {
        countdownText = `Elapsed: ${this.phaseElapsed.toFixed(1)}s`;
        progressRatio = 0.5;
      }
    } else if (this.signalState === "YELLOW") {
      phaseLabel = this.activePhase === 0 ? "NS YELLOW" : "EW YELLOW";
      countdownText = `Yellow Clearance: ${Math.max(0, this.transitionTimer).toFixed(1)}s`;
      progressRatio = Math.min(1, Math.max(0, this.transitionTimer / this.yellowDuration));
    } else {
      phaseLabel = "ALL-RED CLEARANCE";
      countdownText = `All-Red Clearance: ${Math.max(0, this.transitionTimer).toFixed(1)}s`;
      progressRatio = Math.min(1, Math.max(0, this.transitionTimer / this.allRedDuration));
    }

    return {
      avgWait,
      queues,
      totalQueue: queues.N + queues.S + queues.E + queues.W,
      vehiclesPassed: this.vehiclesPassed,
      throughputPerMin,
      avgQueue,
      phaseLabel,
      countdownText,
      progressRatio,
      arrivalSignature: this.getArrivalSignature()
    };
  }

  render() {
    if (!this.ctx || !this.canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const targetW = this.size * dpr;
    const targetH = this.size * dpr;
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);

    const c = this.center;
    const rw = this.roadHalfWidth;
    const isLight = document.documentElement.getAttribute("data-theme") === "light";

    ctx.fillStyle = isLight ? "#dbe4ef" : "#0b1220";
    ctx.fillRect(0, 0, this.size, this.size);

    ctx.fillStyle = isLight ? "#334155" : "#182234";
    ctx.fillRect(c - rw, 0, rw * 2, this.size);
    ctx.fillRect(0, c - rw, this.size, rw * 2);

    ctx.fillStyle = isLight ? "#475569" : "#223048";
    ctx.fillRect(c - rw, c - rw, rw * 2, rw * 2);

    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(c, 0);
    ctx.lineTo(c, c - rw);
    ctx.moveTo(c, c + rw);
    ctx.lineTo(c, this.size);
    ctx.moveTo(0, c);
    ctx.lineTo(c - rw, c);
    ctx.moveTo(c + rw, c);
    ctx.lineTo(this.size, c);
    ctx.stroke();

    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([12, 12]);
    ctx.beginPath();
    const laneMid = rw / 2;
    ctx.moveTo(c - laneMid, 0);
    ctx.lineTo(c - laneMid, c - rw);
    ctx.moveTo(c + laneMid, 0);
    ctx.lineTo(c + laneMid, c - rw);
    ctx.moveTo(c - laneMid, c + rw);
    ctx.lineTo(c - laneMid, this.size);
    ctx.moveTo(c + laneMid, c + rw);
    ctx.lineTo(c + laneMid, this.size);

    ctx.moveTo(0, c - laneMid);
    ctx.lineTo(c - rw, c - laneMid);
    ctx.moveTo(0, c + laneMid);
    ctx.lineTo(c - rw, c + laneMid);
    ctx.moveTo(c + rw, c - laneMid);
    ctx.lineTo(this.size, c - laneMid);
    ctx.moveTo(c + rw, c + laneMid);
    ctx.lineTo(this.size, c + laneMid);
    ctx.stroke();
    ctx.setLineDash([]);

    this.drawLaneArrows(ctx);

    const sl = this.stopLineDist;
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(c, c - sl);
    ctx.lineTo(c + rw, c - sl);
    ctx.moveTo(c - rw, c + sl);
    ctx.lineTo(c, c + sl);
    ctx.moveTo(c + sl, c);
    ctx.lineTo(c + sl, c + rw);
    ctx.moveTo(c - sl, c - rw);
    ctx.lineTo(c - sl, c);
    ctx.stroke();

    this.drawSignals(ctx);
    this.drawVehicles(ctx);
    this.drawApproachBadges(ctx);
    this.drawDirectionLabels(ctx);

    ctx.restore();
  }

  drawLaneArrows(ctx) {
    const c = this.center;
    const d = 135;
    ctx.strokeStyle = "rgba(226, 232, 240, 0.35)";
    ctx.lineWidth = 1.6;

    for (const lane of [18, 44]) {
      ctx.beginPath();
      ctx.moveTo(c + lane, c - d - 10);
      ctx.lineTo(c + lane, c - d + 10);
      ctx.lineTo(c + lane - 4, c - d + 5);
      ctx.moveTo(c + lane, c - d + 10);
      ctx.lineTo(c + lane + 4, c - d + 5);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(c - lane, c + d + 10);
      ctx.lineTo(c - lane, c + d - 10);
      ctx.lineTo(c - lane - 4, c + d - 5);
      ctx.moveTo(c - lane, c + d - 10);
      ctx.lineTo(c - lane + 4, c + d - 5);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(c - d - 10, c - lane);
      ctx.lineTo(c - d + 10, c - lane);
      ctx.lineTo(c - d + 5, c - lane - 4);
      ctx.moveTo(c - d + 10, c - lane);
      ctx.lineTo(c - d + 5, c - lane + 4);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(c + d + 10, c + lane);
      ctx.lineTo(c + d - 10, c + lane);
      ctx.lineTo(c + d - 5, c + lane - 4);
      ctx.moveTo(c + d - 10, c + lane);
      ctx.lineTo(c + d - 5, c + lane + 4);
      ctx.stroke();
    }
  }

  getSignalColor(isNS) {
    const activeIsNS = this.activePhase === 0;
    if (this.signalState === "ALL_RED") return "#ef4444";
    if (isNS === activeIsNS) {
      return this.signalState === "GREEN" ? "#10b981" : "#f59e0b";
    }
    return "#ef4444";
  }

  getSignalTimerOverlay(isNS) {
    const activeIsNS = this.activePhase === 0;
    if (this.signalState === "ALL_RED") return this.transitionTimer.toFixed(0);
    if (isNS === activeIsNS) {
      if (this.signalState === "YELLOW") return this.transitionTimer.toFixed(0);
      if (this.controller && typeof this.controller.greenDuration === "number") {
        return Math.max(0, this.controller.greenDuration - this.phaseElapsed).toFixed(0);
      }
      return Math.floor(this.phaseElapsed).toString();
    }
    return "";
  }

  drawSignals(ctx) {
    const c = this.center;
    const offset = this.roadHalfWidth + 18;
    const nsColor = this.getSignalColor(true);
    const ewColor = this.getSignalColor(false);
    const nsTimer = this.getSignalTimerOverlay(true);
    const ewTimer = this.getSignalTimerOverlay(false);

    const lights = [
      { x: c + offset, y: c - offset, color: nsColor, text: nsTimer },
      { x: c - offset, y: c + offset, color: nsColor, text: nsTimer },
      { x: c + offset, y: c + offset, color: ewColor, text: ewTimer },
      { x: c - offset, y: c - offset, color: ewColor, text: ewTimer }
    ];

    for (const l of lights) {
      ctx.fillStyle = "#090e1a";
      ctx.beginPath();
      ctx.arc(l.x, l.y, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = l.color;
      ctx.beginPath();
      ctx.arc(l.x, l.y, 11, 0, Math.PI * 2);
      ctx.fill();

      if (l.text) {
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 10px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(l.text, l.x, l.y + 0.5);
      }
    }
  }

  drawVehicles(ctx) {
    const c = this.center;
    const dirs = ["N", "S", "E", "W"];

    for (const dir of dirs) {
      for (const v of this.vehicles[dir]) {
        let x = 0;
        let y = 0;
        let w = v.width;
        let h = v.length;
        let horizontal = false;
        let forwardSign = 1;

        if (dir === "N") {
          x = c + v.laneOffset;
          y = c + v.distance;
          forwardSign = 1;
        } else if (dir === "S") {
          x = c - v.laneOffset;
          y = c - v.distance;
          forwardSign = -1;
        } else if (dir === "E") {
          x = c - v.distance;
          y = c + v.laneOffset;
          w = v.length;
          h = v.width;
          horizontal = true;
          forwardSign = 1;
        } else if (dir === "W") {
          x = c + v.distance;
          y = c - v.laneOffset;
          w = v.length;
          h = v.width;
          horizontal = true;
          forwardSign = -1;
        }

        if (v.isEmergency) {
          const pulse = 10 + Math.sin(this.simTime * 14) * 5;
          ctx.fillStyle = "rgba(239, 68, 68, 0.28)";
          ctx.beginPath();
          ctx.arc(x, y, Math.max(w, h) * 0.7 + pulse, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
        ctx.beginPath();
        ctx.roundRect(x - w / 2 + 2, y - h / 2 + 2, w, h, 3);
        ctx.fill();

        ctx.fillStyle = v.color;
        ctx.beginPath();
        ctx.roundRect(x - w / 2, y - h / 2, w, h, 3);
        ctx.fill();

        if (v.type === "bus") {
          ctx.fillStyle = "rgba(15, 23, 42, 0.45)";
          if (horizontal) {
            ctx.fillRect(x - w * 0.32, y - h * 0.3, w * 0.64, h * 0.6);
          } else {
            ctx.fillRect(x - w * 0.3, y - h * 0.32, w * 0.6, h * 0.64);
          }
        }

        ctx.fillStyle = "#fef08a";
        ctx.fillRect(x - 1.5, y - 1.5, 3, 3);

        if (v.speed < 2) {
          ctx.fillStyle = "#ff4d4d";
          if (horizontal) {
            const bx = forwardSign > 0 ? x - w / 2 : x + w / 2 - 2;
            ctx.fillRect(bx, y - h / 2 + 1, 2, Math.max(2, h - 2));
          } else {
            const by = forwardSign > 0 ? y - h / 2 : y + h / 2 - 2;
            ctx.fillRect(x - w / 2 + 1, by, Math.max(2, w - 2), 2);
          }
        }

        if (v.isEmergency) {
          const flash = Math.floor(this.simTime * 10) % 2 === 0;
          ctx.fillStyle = flash ? "#ffffff" : "#38bdf8";
          ctx.fillRect(x - 4, y - 4, 8, 8);
        }
      }
    }
  }

  drawApproachBadges(ctx) {
    const c = this.center;
    const qs = this.getQueueLengths();
    const badges = [
      { label: `N: ${qs.N}`, x: c + 92, y: 120 },
      { label: `S: ${qs.S}`, x: c - 92, y: this.size - 120 },
      { label: `W: ${qs.W}`, x: 120, y: c - 92 },
      { label: `E: ${qs.E}`, x: this.size - 120, y: c + 92 }
    ];

    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const b of badges) {
      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      ctx.beginPath();
      ctx.roundRect(b.x - 26, b.y - 11, 52, 22, 6);
      ctx.fill();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(b.label, b.x, b.y + 0.5);
    }
  }

  drawDirectionLabels(ctx) {
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("NORTH (LHT)", this.center, 20);
    ctx.fillText("SOUTH (LHT)", this.center, this.size - 10);
    ctx.fillText("WEST", 32, this.center - 78);
    ctx.fillText("EAST", this.size - 32, this.center + 88);
  }
}