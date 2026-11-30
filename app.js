(() => {
  'use strict';

  const MAX_LOG_ENTRIES = 120;

  const state = {
    nodes: {
      A: { id: 'A', deviceId: 'FL-A01', name: 'Node A', online: true, oledTemp: null },
      B: { id: 'B', deviceId: 'FL-B02', name: 'Node B', online: true, oledTemp: null },
      C: { id: 'C', deviceId: 'FL-C03', name: 'Node C', online: true, oledTemp: null },
    },
    directEnabled: true,
    senderId: 'A',
    receiverId: 'C',
    packetCounter: 0,
    metrics: {
      sent: 0,
      delivered: 0,
      relays: 0,
    },
    isTransmitting: false,
    runToken: 0,
    logCount: 0,
  };

  // DOM References
  const els = {
    canvas: document.getElementById('topology-canvas'),
    svg: document.getElementById('topology-svg'),
    linkAC: document.getElementById('link-ac'),
    linkACGlow: document.getElementById('link-ac-glow'),
    labelACGroup: document.getElementById('label-ac-group'),
    labelACBg: document.getElementById('label-ac-bg'),
    labelACText: document.getElementById('label-ac-text'),

    linkAB: document.getElementById('link-ab'),
    linkABGlow: document.getElementById('link-ab-glow'),
    labelABGroup: document.getElementById('label-ab-group'),
    labelABBg: document.getElementById('label-ab-bg'),
    labelABText: document.getElementById('label-ab-text'),

    linkBC: document.getElementById('link-bc'),
    linkBCGlow: document.getElementById('link-bc-glow'),
    labelBCGroup: document.getElementById('label-bc-group'),
    labelBCBg: document.getElementById('label-bc-bg'),
    labelBCText: document.getElementById('label-bc-text'),

    activeRoutePath: document.getElementById('active-route-path'),
    packetGroup: document.getElementById('packet-group'),
    packetTag: document.getElementById('packet-tag'),
    packetTagBg: document.getElementById('packet-tag-bg'),
    packetTagText: document.getElementById('packet-tag-text'),

    senderSelect: document.getElementById('sender-select'),
    receiverSelect: document.getElementById('receiver-select'),
    messageInput: document.getElementById('message-input'),
    charCounter: document.getElementById('char-counter'),
    sendBtn: document.getElementById('send-btn'),
    toggleDirectBtn: document.getElementById('toggle-direct-btn'),
    toggleRelayBtn: document.getElementById('toggle-relay-btn'),
    resetBtn: document.getElementById('reset-btn'),

    statusDot: document.getElementById('status-dot'),
    statusText: document.getElementById('status-text'),
    inboxBadge: document.getElementById('inbox-badge'),
    inboxBody: document.getElementById('inbox-body'),

    metricSent: document.getElementById('metric-sent'),
    metricDelivered: document.getElementById('metric-delivered'),
    metricRelays: document.getElementById('metric-relays'),
    metricRate: document.getElementById('metric-rate'),

    logCount: document.getElementById('log-count'),
    eventLog: document.getElementById('event-log'),
  };

  const nodeEls = {};
  ['A', 'B', 'C'].forEach((id) => {
    nodeEls[id] = {
      unit: document.getElementById(`node-${id}`),
      chassis: document.getElementById(`chassis-${id}`),
      led: document.getElementById(`led-${id}`),
      rssi: document.getElementById(`rssi-${id}`),
      oledStatus: document.getElementById(`oled-status-${id}`),
      powerChip: document.getElementById(`power-chip-${id}`),
      badge: document.getElementById(`badge-${id}`),
    };
  });

  // Geometry cache for SVG routing
  let geometry = null;
  // Track per-link transient highlight ('tx' | 'ack' | null)
  const linkHighlights = { ab: null, bc: null, ac: null };

  function nowTime() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatPacketId(num) {
    return `PKT-${String(num).padStart(4, '0')}`;
  }

  function addLog(tag, message) {
    state.logCount += 1;
    const entry = document.createElement('div');
    entry.className = 'log-entry';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'log-time';
    timeSpan.textContent = nowTime();

    const tagSpan = document.createElement('span');
    tagSpan.className = `log-tag tag-${tag}`;
    tagSpan.textContent = `[${tag}]`;

    const msgSpan = document.createElement('span');
    msgSpan.className = 'log-msg';
    msgSpan.textContent = message;

    entry.append(timeSpan, tagSpan, msgSpan);
    els.eventLog.appendChild(entry);

    while (els.eventLog.children.length > MAX_LOG_ENTRIES) {
      els.eventLog.removeChild(els.eventLog.firstChild);
    }

    els.eventLog.scrollTop = els.eventLog.scrollHeight;
    els.logCount.textContent = `${state.logCount} ${state.logCount === 1 ? 'EVENT' : 'EVENTS'}`;
  }

  function setStatusBar(dotColor, message) {
    els.statusDot.className = `status-dot ${dotColor}`;
    els.statusText.textContent = message;
  }

  function getNodeRole(nodeId) {
    const { senderId, receiverId } = state;
    if (senderId === receiverId) {
      if (nodeId === senderId) return { label: 'SENDER = RECEIVER', cls: 'role-conflict' };
      if (nodeId === 'B') return { label: 'RELAY NODE', cls: 'role-relay' };
      return { label: 'STANDBY', cls: 'role-standby' };
    }
    if (nodeId === senderId) return { label: 'SENDER', cls: 'role-sender' };
    if (nodeId === receiverId) return { label: 'RECEIVER', cls: 'role-receiver' };

    const isACPair =
      (senderId === 'A' && receiverId === 'C') || (senderId === 'C' && receiverId === 'A');
    if (nodeId === 'B' && isACPair) {
      return { label: 'RELAY NODE', cls: 'role-relay' };
    }
    return { label: 'STANDBY', cls: 'role-standby' };
  }

  function computeRssiBars(nodeId) {
    const node = state.nodes[nodeId];
    if (!node.online) return 0;

    let activePeers = 0;
    if (nodeId === 'A') {
      if (state.nodes.B.online) activePeers += 2;
      if (state.directEnabled && state.nodes.C.online) activePeers += 2;
    } else if (nodeId === 'B') {
      if (state.nodes.A.online) activePeers += 2;
      if (state.nodes.C.online) activePeers += 2;
    } else if (nodeId === 'C') {
      if (state.nodes.B.online) activePeers += 2;
      if (state.directEnabled && state.nodes.A.online) activePeers += 2;
    }
    return activePeers === 0 ? 1 : Math.min(4, activePeers);
  }

  function renderNodes() {
    ['A', 'B', 'C'].forEach((id) => {
      const node = state.nodes[id];
      const dom = nodeEls[id];
      const role = getNodeRole(id);

      dom.unit.classList.toggle('is-offline', !node.online);
      dom.unit.setAttribute('aria-pressed', String(node.online));
      dom.unit.setAttribute(
        'aria-label',
        `${node.name} ${node.deviceId}, ${node.online ? 'online' : 'offline'}, role ${role.label}, click to toggle power`
      );

      // Power chip
      dom.powerChip.textContent = node.online ? 'ON' : 'OFF';
      dom.powerChip.className = `power-chip ${node.online ? 'online' : 'offline'}`;

      // Role badge
      dom.badge.textContent = role.label;
      dom.badge.className = `role-badge ${role.cls}`;

      // RSSI bars
      const barsCount = computeRssiBars(id);
      const bars = dom.rssi.querySelectorAll('.bar');
      bars.forEach((bar, idx) => {
        bar.classList.toggle('active', idx < barsCount);
      });

      // OLED & LED state
      if (!node.online) {
        dom.oledStatus.textContent = 'OFFLINE';
        dom.oledStatus.className = 'oled-status offline';
        dom.led.className = 'status-led offline';
        dom.unit.classList.remove('is-tx', 'is-rx', 'is-ack');
      } else if (node.oledTemp) {
        dom.oledStatus.textContent = node.oledTemp.text;
        dom.oledStatus.className = `oled-status ${node.oledTemp.mode}`;
        dom.led.className = `status-led ${node.oledTemp.led || 'online'}`;
      } else {
        const idleText = role.label === 'RELAY NODE' ? 'RELAY' : 'READY';
        dom.oledStatus.textContent = idleText;
        dom.oledStatus.className = 'oled-status';
        dom.led.className = 'status-led online';
      }
    });
  }

  function syncControlButtons() {
    els.toggleDirectBtn.textContent = `Direct A \u2194 C: ${state.directEnabled ? 'ON' : 'OFF'}`;
    els.toggleDirectBtn.classList.toggle('active', state.directEnabled);
    els.toggleDirectBtn.classList.toggle('off', !state.directEnabled);
    els.toggleDirectBtn.setAttribute('aria-pressed', String(state.directEnabled));

    const relayOnline = state.nodes.B.online;
    els.toggleRelayBtn.textContent = `Relay node B: ${relayOnline ? 'ON' : 'OFF'}`;
    els.toggleRelayBtn.classList.toggle('active', relayOnline);
    els.toggleRelayBtn.classList.toggle('off', !relayOnline);
    els.toggleRelayBtn.setAttribute('aria-pressed', String(relayOnline));

    els.sendBtn.disabled = state.isTransmitting;
    els.senderSelect.disabled = state.isTransmitting;
    els.receiverSelect.disabled = state.isTransmitting;
  }

  function renderMetrics() {
    const { sent, delivered, relays } = state.metrics;
    const rate = sent > 0 ? Math.round((delivered / sent) * 100) : 0;

    els.metricSent.textContent = String(sent);
    els.metricDelivered.textContent = String(delivered);
    els.metricRelays.textContent = String(relays);
    els.metricRate.textContent = `${rate}%`;
  }

  function isLinkActive(linkKey) {
    if (linkKey === 'ab') return state.nodes.A.online && state.nodes.B.online;
    if (linkKey === 'bc') return state.nodes.B.online && state.nodes.C.online;
    if (linkKey === 'ac') return state.directEnabled && state.nodes.A.online && state.nodes.C.online;
    return false;
  }

  function applyLinkVisualStates() {
    const mapping = [
      { key: 'ab', path: els.linkAB, glow: els.linkABGlow, label: els.labelABGroup },
      { key: 'bc', path: els.linkBC, glow: els.linkBCGlow, label: els.labelBCGroup },
      { key: 'ac', path: els.linkAC, glow: els.linkACGlow, label: els.labelACGroup },
    ];

    mapping.forEach(({ key, path, glow, label }) => {
      const highlight = linkHighlights[key];
      const active = isLinkActive(key);

      path.classList.remove('active', 'disabled', 'transmitting', 'ack');
      glow.classList.remove('disabled', 'transmitting', 'ack');
      label.classList.remove('disabled', 'transmitting', 'ack');

      if (highlight === 'tx') {
        path.classList.add('transmitting');
        glow.classList.add('transmitting');
        label.classList.add('transmitting');
      } else if (highlight === 'ack') {
        path.classList.add('ack');
        glow.classList.add('ack');
        label.classList.add('ack');
      } else if (active) {
        path.classList.add('active');
      } else {
        path.classList.add('disabled');
        glow.classList.add('disabled');
        label.classList.add('disabled');
      }
    });
  }

  function positionSvgLabel(groupEl, bgEl, textEl, x, y, padX = 8, padY = 4) {
    textEl.setAttribute('x', String(x));
    textEl.setAttribute('y', String(y));
    const bbox = textEl.getBBox();
    bgEl.setAttribute('x', String(bbox.x - padX));
    bgEl.setAttribute('y', String(bbox.y - padY));
    bgEl.setAttribute('width', String(bbox.width + padX * 2));
    bgEl.setAttribute('height', String(bbox.height + padY * 2));
  }

  function layoutLinks() {
    const canvasRect = els.canvas.getBoundingClientRect();
    if (!canvasRect.width || !canvasRect.height) return;

    const centerOf = (id) => {
      const r = nodeEls[id].chassis.getBoundingClientRect();
      return {
        x: r.left - canvasRect.left + r.width / 2,
        y: r.top - canvasRect.top + r.height / 2,
        width: r.width,
      };
    };

    const pA = centerOf('A');
    const pB = centerOf('B');
    const pC = centerOf('C');

    els.svg.setAttribute('viewBox', `0 0 ${canvasRect.width} ${canvasRect.height}`);

    // Straight segments A-B and B-C
    const dAB = `M ${pA.x} ${pA.y} L ${pB.x} ${pB.y}`;
    const dBC = `M ${pB.x} ${pB.y} L ${pC.x} ${pC.y}`;

    // Curved quadratic Bezier arc A-C above antennas
    const apexY = canvasRect.width < 540 ? 33 : 37;
    const ctrlX = (pA.x + pC.x) / 2;
    const ctrlY = 2 * apexY - pA.y;
    const dAC = `M ${pA.x} ${pA.y} Q ${ctrlX} ${ctrlY} ${pC.x} ${pC.y}`;

    els.linkAB.setAttribute('d', dAB);
    els.linkABGlow.setAttribute('d', dAB);
    els.linkBC.setAttribute('d', dBC);
    els.linkBCGlow.setAttribute('d', dBC);
    els.linkAC.setAttribute('d', dAC);
    els.linkACGlow.setAttribute('d', dAC);

    geometry = {
      pA,
      pB,
      pC,
      ctrlX,
      ctrlY,
      apexY,
      canvasWidth: canvasRect.width,
    };

    // Position SVG labels cleanly without overlapping transceiver chassis
    positionSvgLabel(els.labelACGroup, els.labelACBg, els.labelACText, ctrlX, apexY - 18, 9, 3.5);

    const gapAB = Math.abs(pB.x - pA.x) - pA.width;
    const hopLabelY = gapAB < 130 ? canvasRect.height - 17 : pA.y + 20;
    const hopPadX = gapAB < 130 ? 5 : 7;

    positionSvgLabel(
      els.labelABGroup,
      els.labelABBg,
      els.labelABText,
      (pA.x + pB.x) / 2,
      hopLabelY,
      hopPadX,
      3.5
    );
    positionSvgLabel(
      els.labelBCGroup,
      els.labelBCBg,
      els.labelBCText,
      (pB.x + pC.x) / 2,
      hopLabelY,
      hopPadX,
      3.5
    );

    applyLinkVisualStates();
  }

  function buildSegmentPath(fromId, toId, viaDirectArc = false) {
    if (!geometry) layoutLinks();
    const pts = { A: geometry.pA, B: geometry.pB, C: geometry.pC };
    const fromPt = pts[fromId];
    const toPt = pts[toId];
    if (viaDirectArc) {
      return `M ${fromPt.x} ${fromPt.y} Q ${geometry.ctrlX} ${geometry.ctrlY} ${toPt.x} ${toPt.y}`;
    }
    return `M ${fromPt.x} ${fromPt.y} L ${toPt.x} ${toPt.y}`;
  }

  function sleep(ms, runToken) {
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve(runToken === state.runToken);
      }, ms);
    });
  }

  function animatePacketSegment({ pathD, durationMs, mode, tagText, endProgress = 1, runToken }) {
    return new Promise((resolve) => {
      if (runToken !== state.runToken) {
        resolve(false);
        return;
      }

      els.activeRoutePath.setAttribute('d', pathD);
      els.activeRoutePath.className = `active-route-path ${mode}`;

      els.packetGroup.style.display = 'block';
      els.packetGroup.setAttribute('class', `packet-group mode-${mode}`);
      els.packetTagText.textContent = tagText;

      // Resize floating packet tag pill to fit text
      const tagBox = els.packetTagText.getBBox();
      const tagW = Math.max(40, tagBox.width + 12);
      els.packetTagBg.setAttribute('x', String(-tagW / 2));
      els.packetTagBg.setAttribute('width', String(tagW));

      const totalLen = els.activeRoutePath.getTotalLength();
      const startTime = performance.now();

      function frame(now) {
        if (runToken !== state.runToken) {
          els.packetGroup.style.display = 'none';
          els.activeRoutePath.className = 'active-route-path';
          resolve(false);
          return;
        }

        const rawT = Math.min(1, (now - startTime) / durationMs);
        const eased = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
        const dist = totalLen * (eased * endProgress);
        const pt = els.activeRoutePath.getPointAtLength(dist);

        els.packetGroup.setAttribute('transform', `translate(${pt.x.toFixed(2)}, ${pt.y.toFixed(2)})`);
        // Flip packet tag below the dot near top curve apex so it never clips or collides
        els.packetTag.setAttribute('transform', pt.y < 56 ? 'translate(0, 19)' : 'translate(0, -19)');

        if (rawT < 1) {
          requestAnimationFrame(frame);
        } else {
          resolve(true);
        }
      }

      requestAnimationFrame(frame);
    });
  }

  function hidePacketOverlay() {
    els.packetGroup.style.display = 'none';
    els.activeRoutePath.className = 'active-route-path';
    linkHighlights.ab = null;
    linkHighlights.bc = null;
    linkHighlights.ac = null;
    applyLinkVisualStates();
  }

  function setNodeTransientState(nodeId, { oledText, oledMode, led, rfClass }) {
    const node = state.nodes[nodeId];
    const dom = nodeEls[nodeId];
    dom.unit.classList.remove('is-tx', 'is-rx', 'is-ack');
    if (rfClass) dom.unit.classList.add(rfClass);

    if (oledText) {
      node.oledTemp = { text: oledText, mode: oledMode, led };
    } else {
      node.oledTemp = null;
    }
    renderNodes();
  }

  function clearAllTransientNodes() {
    ['A', 'B', 'C'].forEach((id) => {
      state.nodes[id].oledTemp = null;
      nodeEls[id].unit.classList.remove('is-tx', 'is-rx', 'is-ack');
    });
    renderNodes();
  }

  function renderInbox({ status, pktId, routeText, payload, failureReason }) {
    els.inboxBody.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'inbox-message-card';

    const metaRow = document.createElement('div');
    metaRow.className = 'inbox-meta-row';

    const leftMeta = document.createElement('span');
    const pktSpan = document.createElement('span');
    pktSpan.className = 'inbox-pkt';
    pktSpan.textContent = pktId;
    leftMeta.appendChild(pktSpan);
    leftMeta.append(` · ${routeText}`);

    const rightMeta = document.createElement('span');
    rightMeta.textContent = nowTime();
    metaRow.append(leftMeta, rightMeta);

    const bodyEl = document.createElement('p');
    bodyEl.className = `inbox-payload ${status === 'dropped' ? 'dropped' : ''}`;
    if (status === 'delivered') {
      bodyEl.textContent = `"${payload}"`;
      els.inboxBadge.textContent = 'DELIVERED · ACK RX';
      els.inboxBadge.className = 'inbox-badge delivered';
    } else {
      bodyEl.textContent = `Packet dropped: ${failureReason}`;
      els.inboxBadge.textContent = 'DROPPED · NO ACK';
      els.inboxBadge.className = 'inbox-badge dropped';
    }

    card.append(metaRow, bodyEl);
    els.inboxBody.appendChild(card);
  }

  function getLinkKey(n1, n2) {
    const pair = [n1, n2].sort().join('').toLowerCase();
    return pair; // 'ab', 'bc', or 'ac'
  }

  function resolveRoute(senderId, receiverId) {
    const isAC =
      (senderId === 'A' && receiverId === 'C') || (senderId === 'C' && receiverId === 'A');

    if (!isAC) {
      // Adjacent pair: A-B or B-C
      if (!state.nodes[receiverId].online) {
        return {
          mode: 'adjacent-drop',
          hops: [[senderId, receiverId]],
          reason: `Receiver ${state.nodes[receiverId].name} (${state.nodes[receiverId].deviceId}) is powered OFF.`,
        };
      }
      return {
        mode: 'direct-hop',
        hops: [[senderId, receiverId]],
        viaArc: false,
      };
    }

    // A <-> C routing logic
    if (state.directEnabled) {
      if (state.nodes[senderId].online && state.nodes[receiverId].online) {
        return {
          mode: 'direct-los',
          hops: [[senderId, receiverId]],
          viaArc: true,
        };
      }
      return {
        mode: 'direct-los-drop',
        hops: [[senderId, receiverId]],
        viaArc: true,
        reason: `Receiver ${state.nodes[receiverId].name} (${state.nodes[receiverId].deviceId}) is offline and unreachable.`,
      };
    }

    // Direct A <-> C is OFF: try 2-hop relay through Node B
    if (!state.nodes.B.online) {
      return {
        mode: 'no-path-drop',
        hops: [],
        reason: `Direct A \u2194 C link is OFF and Relay Node B (${state.nodes.B.deviceId}) is offline.`,
      };
    }

    if (!state.nodes[receiverId].online) {
      return {
        mode: 'relay-hop2-drop',
        hops: [
          [senderId, 'B'],
          ['B', receiverId],
        ],
        reason: `Relay ${state.nodes.B.deviceId} forwarded frame, but Receiver ${state.nodes[receiverId].name} (${state.nodes[receiverId].deviceId}) is offline.`,
      };
    }

    return {
      mode: 'relay-2hop',
      hops: [
        [senderId, 'B'],
        ['B', receiverId],
      ],
      viaArc: false,
    };
  }

  async function handleSendMessage() {
    if (state.isTransmitting) return;

    const senderId = state.senderId;
    const receiverId = state.receiverId;
    const rawMsg = els.messageInput.value.trim();

    if (!rawMsg) {
      setStatusBar('amber', 'Enter a short text message before transmitting.');
      addLog('SYSTEM', 'TX aborted: text message payload cannot be empty.');
      els.messageInput.focus();
      return;
    }

    if (senderId === receiverId) {
      setStatusBar('red', 'Cannot transmit: MESSAGE FROM and SEND TO must be different nodes.');
      addLog(
        'SYSTEM',
        `Validation failed: sender (${state.nodes[senderId].deviceId}) and receiver must differ.`
      );
      return;
    }

    const sender = state.nodes[senderId];
    const receiver = state.nodes[receiverId];

    if (!sender.online) {
      setStatusBar('red', `Transmission blocked: ${sender.name} (${sender.deviceId}) is powered OFF.`);
      addLog('POWER', `TX aborted: ${sender.deviceId} is offline — press node to power ON.`);
      return;
    }

    // Begin transmission lifecycle
    clearAllTransientNodes();
    state.isTransmitting = true;
    state.runToken += 1;
    const token = state.runToken;
    syncControlButtons();

    state.packetCounter += 1;
    const pktId = formatPacketId(state.packetCounter);
    state.metrics.sent += 1;
    renderMetrics();

    const route = resolveRoute(senderId, receiverId);
    const preview = rawMsg.length > 36 ? `${rawMsg.slice(0, 33)}...` : rawMsg;

    addLog('RADIO', `${sender.deviceId} channel clear (868/915 MHz); keying LoRa TX burst.`);
    addLog('TX', `${pktId} | ${sender.deviceId} -> ${receiver.deviceId} | "${preview}" (${rawMsg.length} B)`);

    // Sender enters TX state
    setNodeTransientState(senderId, {
      oledText: 'TX...',
      oledMode: 'tx',
      led: 'tx',
      rfClass: 'is-tx',
    });

    if (route.mode === 'no-path-drop') {
      setStatusBar('red', `${pktId} dropped — no direct LOS or relay path available.`);
      addLog('NETWORK', `Route lookup ${sender.deviceId} -> ${receiver.deviceId} failed: no active link.`);
      await sleep(700, token);
      if (token !== state.runToken) return;

      addLog('DROP', `${pktId} dropped: ${route.reason}`);
      renderInbox({
        status: 'dropped',
        pktId,
        routeText: `${sender.deviceId} \u2717 ${receiver.deviceId}`,
        failureReason: route.reason,
      });
      clearAllTransientNodes();
      hidePacketOverlay();
      state.isTransmitting = false;
      syncControlButtons();
      return;
    }

    if (route.mode === 'direct-los' || route.mode === 'direct-hop') {
      const viaArc = Boolean(route.viaArc);
      const linkKey = getLinkKey(senderId, receiverId);
      const routeLabel = viaArc
        ? `${sender.deviceId} \u2192 ${receiver.deviceId} (Direct LOS)`
        : `${sender.deviceId} \u2192 ${receiver.deviceId} (1-Hop)`;

      addLog(
        'NETWORK',
        viaArc
          ? `Direct LOS arc selected for ${pktId} (${sender.deviceId} -> ${receiver.deviceId}).`
          : `Single-hop path selected for ${pktId} (${sender.deviceId} -> ${receiver.deviceId}).`
      );
      setStatusBar('amber', `Transmitting ${pktId}: ${routeLabel}...`);

      linkHighlights[linkKey] = 'tx';
      applyLinkVisualStates();

      const ok = await animatePacketSegment({
        pathD: buildSegmentPath(senderId, receiverId, viaArc),
        durationMs: viaArc ? 1050 : 820,
        mode: 'tx',
        tagText: pktId,
        runToken: token,
      });
      if (!ok) return;

      // Receiver decodes packet
      setNodeTransientState(senderId, { oledText: 'WAIT ACK', oledMode: 'tx', led: 'tx', rfClass: null });
      setNodeTransientState(receiverId, { oledText: 'RX OK', oledMode: 'rx', led: 'online', rfClass: 'is-rx' });
      addLog('RX', `${pktId} decoded at ${receiver.deviceId} (RSSI -74 dBm, SNR +8.5 dB).`);

      renderInbox({
        status: 'delivered',
        pktId,
        routeText: routeLabel,
        payload: rawMsg,
      });

      // Return green ACK pulse
      setStatusBar('cyan', `${pktId} received by ${receiver.deviceId}. Sending link-layer ACK...`);
      setNodeTransientState(receiverId, { oledText: 'RX OK', oledMode: 'rx', led: 'online', rfClass: 'is-ack' });
      linkHighlights[linkKey] = 'ack';
      applyLinkVisualStates();

      const ackOk = await animatePacketSegment({
        pathD: buildSegmentPath(receiverId, senderId, viaArc),
        durationMs: viaArc ? 800 : 650,
        mode: 'ack',
        tagText: 'ACK',
        runToken: token,
      });
      if (!ackOk) return;

      state.metrics.delivered += 1;
      renderMetrics();
      addLog('ACK', `${pktId} link-layer ACK confirmed at ${sender.deviceId}.`);
      setStatusBar('green', `${pktId} delivered via ${routeLabel} · ACK confirmed.`);

      hidePacketOverlay();
      // Keep RX OK briefly on receiver while restoring sender
      setNodeTransientState(senderId, { oledText: null });
      setNodeTransientState(receiverId, { oledText: 'RX OK', oledMode: 'rx', led: 'online', rfClass: 'is-rx' });

      state.isTransmitting = false;
      syncControlButtons();

      const stillValid = await sleep(2600, token);
      if (stillValid && !state.isTransmitting) {
        clearAllTransientNodes();
      }
      return;
    }

    if (route.mode === 'adjacent-drop' || route.mode === 'direct-los-drop') {
      const viaArc = Boolean(route.viaArc);
      const linkKey = getLinkKey(senderId, receiverId);
      setStatusBar('amber', `Transmitting ${pktId} toward ${receiver.deviceId}...`);
      addLog('NETWORK', `Attempting ${viaArc ? 'direct LOS' : '1-hop'} TX to ${receiver.deviceId}.`);

      linkHighlights[linkKey] = 'tx';
      applyLinkVisualStates();

      const ok = await animatePacketSegment({
        pathD: buildSegmentPath(senderId, receiverId, viaArc),
        durationMs: 780,
        mode: 'drop',
        tagText: pktId,
        endProgress: 0.88,
        runToken: token,
      });
      if (!ok) return;

      addLog('DROP', `${pktId} dropped — ${route.reason}`);
      setStatusBar('red', `${pktId} dropped — ${route.reason}`);
      renderInbox({
        status: 'dropped',
        pktId,
        routeText: `${sender.deviceId} \u2717 ${receiver.deviceId}`,
        failureReason: route.reason,
      });

      await sleep(350, token);
      if (token !== state.runToken) return;
      hidePacketOverlay();
      clearAllTransientNodes();
      state.isTransmitting = false;
      syncControlButtons();
      return;
    }

    if (route.mode === 'relay-2hop' || route.mode === 'relay-hop2-drop') {
      const hop1Key = getLinkKey(senderId, 'B');
      const hop2Key = getLinkKey('B', receiverId);
      const routeLabel = `${sender.deviceId} \u2192 ${state.nodes.B.deviceId} \u2192 ${receiver.deviceId} (2-Hop Relay)`;

      addLog('NETWORK', `Direct LOS disabled; routing ${pktId} via 2-hop relay ${state.nodes.B.deviceId}.`);
      setStatusBar('amber', `Transmitting ${pktId} (Hop 1/2: ${sender.deviceId} \u2192 ${state.nodes.B.deviceId})...`);

      linkHighlights[hop1Key] = 'tx';
      applyLinkVisualStates();

      const hop1Ok = await animatePacketSegment({
        pathD: buildSegmentPath(senderId, 'B', false),
        durationMs: 760,
        mode: 'tx',
        tagText: pktId,
        runToken: token,
      });
      if (!hop1Ok) return;

      // Node B switches to FWD... and increments Relay forwards
      setNodeTransientState(senderId, { oledText: 'WAIT ACK', oledMode: 'tx', led: 'tx', rfClass: null });
      setNodeTransientState('B', { oledText: 'FWD...', oledMode: 'tx', led: 'tx', rfClass: 'is-tx' });
      state.metrics.relays += 1;
      renderMetrics();

      addLog('RELAY', `${pktId} | ${state.nodes.B.deviceId} forwarding hop 2/2 -> ${receiver.deviceId}.`);
      setStatusBar('amber', `Relaying ${pktId} via ${state.nodes.B.deviceId} (Hop 2/2 \u2192 ${receiver.deviceId})...`);

      linkHighlights[hop1Key] = null;
      linkHighlights[hop2Key] = 'tx';
      applyLinkVisualStates();

      if (route.mode === 'relay-hop2-drop') {
        const hop2DropOk = await animatePacketSegment({
          pathD: buildSegmentPath('B', receiverId, false),
          durationMs: 720,
          mode: 'drop',
          tagText: pktId,
          endProgress: 0.88,
          runToken: token,
        });
        if (!hop2DropOk) return;

        addLog('DROP', `${pktId} dropped at hop 2 — ${route.reason}`);
        setStatusBar('red', `${pktId} dropped at hop 2 — ${route.reason}`);
        renderInbox({
          status: 'dropped',
          pktId,
          routeText: `${sender.deviceId} \u2192 ${state.nodes.B.deviceId} \u2717 ${receiver.deviceId}`,
          failureReason: route.reason,
        });

        await sleep(350, token);
        if (token !== state.runToken) return;
        hidePacketOverlay();
        clearAllTransientNodes();
        state.isTransmitting = false;
        syncControlButtons();
        return;
      }

      const hop2Ok = await animatePacketSegment({
        pathD: buildSegmentPath('B', receiverId, false),
        durationMs: 760,
        mode: 'tx',
        tagText: pktId,
        runToken: token,
      });
      if (!hop2Ok) return;

      // Receiver decodes relayed frame
      setNodeTransientState('B', { oledText: 'RELAY', oledMode: '', led: 'online', rfClass: null });
      setNodeTransientState(receiverId, { oledText: 'RX OK', oledMode: 'rx', led: 'online', rfClass: 'is-rx' });
      addLog('RX', `${pktId} decoded at ${receiver.deviceId} via relay ${state.nodes.B.deviceId}.`);

      renderInbox({
        status: 'delivered',
        pktId,
        routeText: routeLabel,
        payload: rawMsg,
      });

      // Multi-hop ACK return pulse: Receiver -> B -> Sender
      setStatusBar('cyan', `${pktId} delivered. Returning multi-hop link-layer ACK...`);
      setNodeTransientState(receiverId, { oledText: 'RX OK', oledMode: 'rx', led: 'online', rfClass: 'is-ack' });
      linkHighlights[hop2Key] = 'ack';
      applyLinkVisualStates();

      const ack2Ok = await animatePacketSegment({
        pathD: buildSegmentPath(receiverId, 'B', false),
        durationMs: 560,
        mode: 'ack',
        tagText: 'ACK',
        runToken: token,
      });
      if (!ack2Ok) return;

      setNodeTransientState('B', { oledText: 'FWD ACK', oledMode: 'rx', led: 'online', rfClass: 'is-ack' });
      linkHighlights[hop2Key] = null;
      linkHighlights[hop1Key] = 'ack';
      applyLinkVisualStates();

      const ack1Ok = await animatePacketSegment({
        pathD: buildSegmentPath('B', senderId, false),
        durationMs: 560,
        mode: 'ack',
        tagText: 'ACK',
        runToken: token,
      });
      if (!ack1Ok) return;

      state.metrics.delivered += 1;
      renderMetrics();
      addLog('ACK', `${pktId} multi-hop ACK confirmed at ${sender.deviceId} via ${state.nodes.B.deviceId}.`);
      setStatusBar('green', `${pktId} delivered via ${routeLabel} · ACK confirmed.`);

      hidePacketOverlay();
      setNodeTransientState(senderId, { oledText: null });
      setNodeTransientState('B', { oledText: null });
      setNodeTransientState(receiverId, { oledText: 'RX OK', oledMode: 'rx', led: 'online', rfClass: 'is-rx' });

      state.isTransmitting = false;
      syncControlButtons();

      const stillValid = await sleep(2600, token);
      if (stillValid && !state.isTransmitting) {
        clearAllTransientNodes();
      }
    }
  }

  function toggleNodePower(nodeId, source = 'canvas') {
    if (state.isTransmitting) {
      setStatusBar('amber', 'Wait for current RF packet transmission to complete before toggling power.');
      return;
    }

    const node = state.nodes[nodeId];
    node.online = !node.online;
    node.oledTemp = null;

    renderNodes();
    syncControlButtons();
    applyLinkVisualStates();

    const powerState = node.online ? 'ON' : 'OFF';
    addLog(
      'POWER',
      `${node.name} (${node.deviceId}) powered ${powerState}${source === 'button' ? ' via control bar' : ''}.`
    );

    if (nodeId === 'B') {
      addLog(
        'NETWORK',
        node.online
          ? `Relay path ${state.nodes.A.deviceId} <-> ${node.deviceId} <-> ${state.nodes.C.deviceId} restored.`
          : `Relay node ${node.deviceId} offline — multi-hop relay links unavailable.`
      );
    } else {
      addLog(
        'NETWORK',
        node.online
          ? `${node.deviceId} rejoined 868/915 MHz mesh topology.`
          : `${node.deviceId} disconnected from RF topology.`
      );
    }

    setStatusBar(
      node.online ? 'green' : 'amber',
      `${node.name} (${node.deviceId}) is now ${node.online ? 'ONLINE' : 'OFFLINE'}.`
    );
  }

  function toggleDirectLink() {
    if (state.isTransmitting) return;
    state.directEnabled = !state.directEnabled;

    renderNodes();
    syncControlButtons();
    applyLinkVisualStates();

    addLog(
      'CONFIG',
      `Direct A \u2194 C LOS link switched ${state.directEnabled ? 'ON' : 'OFF'}.`
    );
    addLog(
      'NETWORK',
      state.directEnabled
        ? 'A <-> C traffic will use direct line-of-sight arc when both endpoints are online.'
        : 'A <-> C traffic will fall back to 2-hop relay via Node B (FL-B02).'
    );
    setStatusBar(
      state.directEnabled ? 'cyan' : 'amber',
      state.directEnabled
        ? 'Direct A \u2194 C line-of-sight link enabled.'
        : 'Direct A \u2194 C link disabled — multi-hop relay via Node B active.'
    );
  }

  function handleRoleChange(changedField) {
    state.senderId = els.senderSelect.value;
    state.receiverId = els.receiverSelect.value;

    clearAllTransientNodes();
    syncControlButtons();

    const sender = state.nodes[state.senderId];
    const receiver = state.nodes[state.receiverId];

    if (state.senderId === state.receiverId) {
      addLog('CONFIG', `Endpoint conflict: both MESSAGE FROM and SEND TO set to ${sender.deviceId}.`);
      setStatusBar('red', 'Warning: MESSAGE FROM and SEND TO cannot be the same node.');
    } else {
      addLog(
        'CONFIG',
        `${changedField === 'sender' ? 'Sender' : 'Receiver'} updated: ${sender.deviceId} -> ${receiver.deviceId}.`
      );
      setStatusBar('cyan', `Route configured: ${sender.name} (${sender.deviceId}) \u2192 ${receiver.name} (${receiver.deviceId}).`);
    }
  }

  function resetDemo() {
    state.runToken += 1;
    state.isTransmitting = false;

    state.nodes.A.online = true;
    state.nodes.B.online = true;
    state.nodes.C.online = true;
    state.nodes.A.oledTemp = null;
    state.nodes.B.oledTemp = null;
    state.nodes.C.oledTemp = null;

    state.directEnabled = true;
    state.senderId = 'A';
    state.receiverId = 'C';
    state.packetCounter = 0;
    state.metrics = { sent: 0, delivered: 0, relays: 0 };
    state.logCount = 0;

    els.senderSelect.value = 'A';
    els.receiverSelect.value = 'C';
    els.messageInput.value = 'Team reached checkpoint. All safe.';
    els.charCounter.textContent = `${els.messageInput.value.length} / 90`;

    els.inboxBadge.textContent = 'AWAITING TX';
    els.inboxBadge.className = 'inbox-badge idle';
    els.inboxBody.innerHTML =
      '<p class="inbox-empty">No packets received yet. Configure a route above and click <strong>Send message</strong> to simulate LoRa transmission.</p>';

    els.eventLog.innerHTML = '';

    hidePacketOverlay();
    clearAllTransientNodes();
    syncControlButtons();
    renderMetrics();
    layoutLinks();

    setStatusBar('green', 'System ready. Nodes FL-A01, FL-B02, and FL-C03 online on 868/915 MHz.');

    addLog('SYSTEM', 'FIELDLINK LoRa simulator initialized (Demo Mode).');
    addLog('RADIO', 'Sub-GHz transceiver front-end locked to 868/915 MHz · SF7 · BW 125 kHz.');
    addLog('NETWORK', '3 nodes online: FL-A01 (Sender), FL-B02 (Relay), FL-C03 (Receiver).');
  }

  // Event Bindings
  ['A', 'B', 'C'].forEach((id) => {
    const unit = nodeEls[id].unit;
    unit.addEventListener('click', () => toggleNodePower(id, 'canvas'));
    unit.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleNodePower(id, 'canvas');
      }
    });
  });

  els.senderSelect.addEventListener('change', () => handleRoleChange('sender'));
  els.receiverSelect.addEventListener('change', () => handleRoleChange('receiver'));

  els.messageInput.addEventListener('input', () => {
    els.charCounter.textContent = `${els.messageInput.value.length} / 90`;
  });

  els.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSendMessage();
    }
  });

  els.sendBtn.addEventListener('click', handleSendMessage);
  els.toggleDirectBtn.addEventListener('click', toggleDirectLink);
  els.toggleRelayBtn.addEventListener('click', () => toggleNodePower('B', 'button'));
  els.resetBtn.addEventListener('click', resetDemo);

  // Dynamic SVG alignment on load, font readiness, resize, and ResizeObserver
  window.addEventListener('resize', layoutLinks);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => layoutLinks());
    ro.observe(els.canvas);
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(layoutLinks);
  }

  // Initialize cleanly
  resetDemo();
})();
