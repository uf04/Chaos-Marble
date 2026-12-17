const SERVER_URL = sessionStorage.getItem('chaosMarbleServerUrl') || 'http://localhost:3000';
const roomCode = String(sessionStorage.getItem('chaosMarbleRoomCode') || 'SOLO-AI').trim().toUpperCase();
const myNickname = sessionStorage.getItem('chaosMarbleNickname') || '플레이어';
const savedPlayers = JSON.parse(sessionStorage.getItem('chaosMarblePlayers') || '[]');
const SOLO_AI_MODE = true;

const hudRoomEl = document.getElementById('hud-room-code');
if (hudRoomEl) {
    hudRoomEl.innerText = `1인 모드 · ${roomCode}`;
}

function playSfx(methodName, ...args) {
    try {
        if (typeof soundFX !== 'undefined' && soundFX && typeof soundFX[methodName] === 'function') {
            soundFX[methodName](...args);
        }
    } catch (e) {}
}

function createInitialGamePlayers(rawPlayers) {
    const baseList = Array.isArray(rawPlayers) && rawPlayers.length > 0
        ? rawPlayers
        : [
            { name: myNickname, isHost: true, isBot: false },
            { name: 'AI 민수', isHost: false, isBot: true },
            { name: 'AI 지훈', isHost: false, isBot: true },
            { name: 'AI 현우', isHost: false, isBot: true }
        ];

    const startingMoney = typeof getStartingMoneyByCount === 'function'
        ? getStartingMoneyByCount(baseList.length)
        : 300;

    return baseList.map((p, idx) => {
        const palette = (typeof PLAYER_COLORS !== 'undefined' && Array.isArray(PLAYER_COLORS))
            ? PLAYER_COLORS[idx % PLAYER_COLORS.length]
            : { hex: '#3498db', phaser: 0x3498db };
        const isHuman = idx === 0 || (!p.isBot && String(p.name || '').trim() === String(myNickname || '').trim());
        return {
            id: `p_${idx + 1}`,
            name: p.name || (isHuman ? myNickname : `AI 봇${idx}`),
            isHost: idx === 0,
            isBot: SOLO_AI_MODE ? !isHuman : !!p.isBot,
            order: idx + 1,
            colorHex: palette.hex,
            colorPhaser: palette.phaser,
            money: startingMoney,
            tileIndex: 0,
            jailTurns: 0,
            pendingDoor: false,
            passives: [],
            holds: [],
            barrierCount: 0,
            reviveCoins: 0,
            nextRollTriple: false,
            nextRollDouble: false,
            consecutiveDoubles: 0,
            jailRelayLeft: 0,
            bankrupted: false
        };
    });
}

let gamePlayers = createInitialGamePlayers(savedPlayers);
let currentTurnOrder = gamePlayers[0] ? gamePlayers[0].order : 1;
let isBusy = false;
let isGameOver = false;
let activeBoardScene = null;
let redCarpetTiles = new Map();
let miracleUsedPlayerIds = new Set();
let miracleSelectedInGame = false;

// =========================================================
// 🤖 AI(컴퓨터) 1인 모드 자동 행동 헬퍼
// =========================================================
function isBotPlayer(player) {
    return !!(player && player.isBot);
}

function getBotDelay(ms = 750) {
    return ms;
}

function scheduleBotModalAction({ actions = [], doorTiles = null, augChoices = null }) {
    if (!SOLO_AI_MODE || isGameOver) return;
    const turnPlayer = getCurrentTurnPlayer();
    if (!isBotPlayer(turnPlayer)) return;

    setTimeout(() => {
        if (!modalEl.classList.contains('open') || isGameOver) return;

        // 1. 증강 선택 -> 랜덤
        if (Array.isArray(augChoices) && augChoices.length > 0) {
            const pick = augChoices[Math.floor(Math.random() * augChoices.length)];
            closeTileModal();
            playSfx('playAugmentSelect');
            if (pick && typeof pick.onSelect === 'function') pick.onSelect(pick);
            return;
        }

        // 2. 타일 선택 -> 어디로든 문은 프리즘 증강 칸(0,3) 또는 카오스 룰렛 칸(8,8) 둘 중 하나, 그 외는 랜덤
        if (Array.isArray(doorTiles) && doorTiles.length > 0) {
            const isDoorSelect = modalTitleEl.innerText.includes('어디로든 문');
            let targetList = doorTiles;
            if (isDoorSelect) {
                const doorTargets = doorTiles.filter(
                    (t) => (t.x === 0 && t.y === 3) || (t.x === 8 && t.y === 8) || t.tier === 'prism' || t.cornerKey === 'roulette'
                );
                if (doorTargets.length > 0) {
                    targetList = doorTargets;
                }
            }
            const pick = targetList[Math.floor(Math.random() * targetList.length)];
            closeTileModal();
            playSfx('playClick');
            if (pick && typeof pick.onSelect === 'function') pick.onSelect(pick);
            return;
        }

        // 3. 버튼 선택 -> 땅 구매는 무조건 구매, 나머지는 랜덤
        if (Array.isArray(actions) && actions.length > 0) {
            const buyBtn = actions.find((a) => a && typeof a.label === 'string' && a.label.startsWith('구매 ('));
            const chosen = buyBtn || actions[Math.floor(Math.random() * actions.length)];
            closeTileModal();
            playSfx('playClick');
            if (chosen && typeof chosen.onClick === 'function') chosen.onClick();
        }
    }, getBotDelay(750));
}

function triggerBotTurnIfNeeded() {
    if (!SOLO_AI_MODE || isBusy || isGameOver || !activeBoardScene) return;
    const turnPlayer = getCurrentTurnPlayer();
    if (!isBotPlayer(turnPlayer) || turnPlayer.bankrupted) return;

    setTimeout(() => {
        if (isBusy || isGameOver || modalEl.classList.contains('open')) return;
        const current = getCurrentTurnPlayer();
        if (!isBotPlayer(current) || current.bankrupted) return;

        if (current.pendingDoor) {
            playSfx('playClick');
            openPendingDoorSelector(current);
            return;
        }
        rollDiceForActivePlayer();
    }, getBotDelay(800));
}

function getAlivePlayers() {
    if (!Array.isArray(gamePlayers)) return [];
    return gamePlayers.filter((p) => p && !p.bankrupted);
}

function getCurrentTurnPlayer() {
    if (!Array.isArray(gamePlayers) || gamePlayers.length === 0) return null;
    const alive = getAlivePlayers();
    const found = alive.find((p) => Number(p.order) === Number(currentTurnOrder));
    if (found) return found;
    const fallback = alive[0] || gamePlayers[0];
    if (fallback && Number(currentTurnOrder) !== Number(fallback.order)) {
        currentTurnOrder = fallback.order;
    }
    return fallback;
}

function isMyTurnNow() {
    const turnPlayer = getCurrentTurnPlayer();
    if (!turnPlayer || turnPlayer.bankrupted) return false;
    if (SOLO_AI_MODE) return !isBotPlayer(turnPlayer);
    return String(turnPlayer.name || '').trim() === String(myNickname || '').trim();
}

function getPlayerById(playerId) {
    return gamePlayers.find((p) => p.id === playerId) || null;
}

function releasePlayerProperties(player) {
    if (!activeBoardScene) return [];
    const soldCities = [];

    activeBoardScene.tiles32.forEach((tile) => {
        if (tile.type === 'property' && tile.ownerId === player.id) {
            soldCities.push(tile.city);
            tile.ownerId = null;
            tile.ownerColorPhaser = null;
            tile.color = tile.baseColor;
            tile.border = tile.baseBorder;
            tile.festivalMult = 1;
        }
    });

    redCarpetTiles.forEach((ownerId, idx) => {
        if (ownerId === player.id) {
            redCarpetTiles.delete(idx);
        }
    });

    activeBoardScene.rebuildRedCarpets();
    activeBoardScene.rebuildPropertyVisuals();
    return soldCities;
}

function evaluateBankruptcyOrMiracle(player) {
    if (player.bankrupted) {
        return { status: 'bankrupted', note: '' };
    }
    if (player.money > 0) {
        return { status: 'ok', note: '' };
    }

    const miracleIdx = player.holds.findIndex((h) => h.id === 'p_miracle');
    if (miracleIdx >= 0 && !miracleUsedPlayerIds.has(player.id)) {
        player.holds.splice(miracleIdx, 1);
        miracleUsedPlayerIds.add(player.id);
        player.reviveCoins = (player.reviveCoins || 0) + 1;
        player.money = 50;
        player.tileIndex = 0;
        player.jailTurns = 0;
        player.pendingDoor = false;
        player.consecutiveDoubles = 0;
        playSfx('playAugmentSelect');
        if (activeBoardScene) {
            activeBoardScene.teleportPlayerToTile(player, 0, { grantLapSalary: false });
            activeBoardScene.rebuildPawns();
        }
        renderSidePanels(gamePlayers);
        return {
            status: 'revived',
            note: `\n🔥 ${player.name}님의 [구사일생] 발동! (부활 코인 +1 · 보유 ${player.reviveCoins}개) 50만 원을 가지고 출발 지점에서 부활했습니다!`
        };
    }

    player.money = 0;
    player.bankrupted = true;
    player.jailTurns = 0;
    player.pendingDoor = false;
    player.nextRollDouble = false;
    player.nextRollTriple = false;
    player.consecutiveDoubles = 0;
    player.jailRelayLeft = 0;

    const soldCities = releasePlayerProperties(player);
    const soldText = soldCities.length > 0
        ? `\n🏚️ 보유 땅 ${soldCities.length}곳(${soldCities.join(', ')})이 매각되어 빈 땅으로 돌아갔습니다.`
        : `\n🏚️ 매각할 보유 땅이 없습니다.`;

    playSfx('playJailAlarm');
    renderSidePanels(gamePlayers);
    if (activeBoardScene) {
        activeBoardScene.rebuildPawns();
    }

    return {
        status: 'bankrupted',
        note: `\n💀 ${player.name}님이 자금 소진으로 파산하여 게임에서 탈락했습니다!${soldText}`
    };
}

function checkWinnerIfSingleSurvivor() {
    if (isGameOver) return true;
    const alive = getAlivePlayers();
    if (alive.length === 1) {
        isGameOver = true;
        isBusy = true;
        const winner = alive[0];
        updateTurnBanner(`🏆 최종 우승: ${winner.order}순서(${winner.name})!`);
        openTileModal({
            title: '🏆 최종 우승!',
            desc: `모든 상대가 파산하여 ${winner.order}순서(${winner.name})님이 최종 우승했습니다!\n최종 보유 자금: ${winner.money.toLocaleString()}만 원`,
            actions: [
                {
                    label: '로비로 돌아가기',
                    variant: 'primary',
                    onClick: () => returnToLobby()
                }
            ]
        });
        return true;
    }
    return false;
}

function hasPassive(player, passiveId) {
    return (player.passives || []).some((a) => a.id === passiveId);
}

function getPlayerSalary(player) {
    if (hasPassive(player, 'g_promotion')) return 150;
    if (hasPassive(player, 's_worker')) return 120;
    return typeof BASE_SALARY !== 'undefined' ? BASE_SALARY : 100;
}

function getPropertyPurchasePrice(tile) {
    const rate = typeof getRoulettePropertyDiscountRate === 'function' ? getRoulettePropertyDiscountRate() : 0;
    return Math.max(1, Math.round(tile.price * (1 - rate)));
}

function getPlayerProperties(player) {
    if (!activeBoardScene) return [];
    return activeBoardScene.tiles32.filter((t) => t.type === 'property' && t.ownerId === player.id);
}

function getMostExpensiveOwnedProperty(player) {
    const owned = getPlayerProperties(player);
    if (owned.length === 0) return null;
    return owned.reduce((best, cur) => (cur.price > best.price ? cur : best), owned[0]);
}

function getTileLineKey(tile) {
    if (tile.y === 0) return 'bottom';
    if (tile.x === 8) return 'left';
    if (tile.y === 8) return 'top';
    if (tile.x === 0) return 'right';
    return 'none';
}

function getPropertyMultiplierBreakdown(tile, owner) {
    if (!owner || owner.bankrupted) return { multiplier: 1, reasons: [], lineMonopolized: false };
    let multiplier = 1;
    const reasons = [];
    let lineMonopolized = false;

    if (tile.festivalMult && tile.festivalMult > 1) {
        multiplier *= tile.festivalMult;
        reasons.push(`축제 x${tile.festivalMult}`);
    }
    if (hasPassive(owner, 'p_chaos_king')) {
        multiplier *= 2;
        reasons.push('부동산왕 x2');
    }
    if (hasPassive(owner, 'p_line_mono')) {
        const line = getTileLineKey(tile);
        const sameLineCount = getPlayerProperties(owner).filter((t) => getTileLineKey(t) === line).length;
        if (sameLineCount >= 2) {
            multiplier *= sameLineCount;
            lineMonopolized = true;
            reasons.push(`라인독점 x${sameLineCount}`);
        }
    }
    if (typeof getRouletteTollMultiplier === 'function') {
        const rMult = getRouletteTollMultiplier(tile);
        if (rMult !== 1) {
            multiplier *= rMult;
            reasons.push(`룰렛 x${rMult}`);
        }
    }
    return { multiplier, reasons, lineMonopolized };
}

function calculatePropertyToll(tile, owner) {
    const baseToll = Math.max(10, Math.round(tile.price * 0.6));
    if (!owner || owner.bankrupted) return baseToll;
    const { multiplier } = getPropertyMultiplierBreakdown(tile, owner);
    return Math.round(baseToll * multiplier);
}

function updateTurnBanner(extraText = '') {
    if (isGameOver) return;
    const turnPlayer = getCurrentTurnPlayer();
    const banner = document.getElementById('hud-turn-status');
    const rollBtn = document.getElementById('btn-roll-dice');

    if (!turnPlayer || !banner || !rollBtn) return;

    rollBtn.classList.remove('door-mode');

    const roundNum = typeof currentRoundTurn !== 'undefined' ? currentRoundTurn : 1;
    const phaseLabel = typeof getRoulettePhaseLabel === 'function' ? getRoulettePhaseLabel() : '노말 상태';
    const turnPrefix = `[${roundNum}턴 · ${phaseLabel}] `;
    const myTurn = isMyTurnNow();

    if (extraText) {
        banner.innerText = extraText.startsWith('[') ? extraText : `${turnPrefix}${extraText}`;
    } else if (isBusy) {
        banner.innerText = `${turnPrefix}${turnPlayer.order}순서(${turnPlayer.name}) 진행 중...`;
    } else if (turnPlayer.pendingDoor) {
        banner.innerText = `${turnPrefix}${turnPlayer.order}순서(${turnPlayer.name}) 어디로든 문 이동 턴!`;
    } else if (turnPlayer.jailTurns > 0) {
        banner.innerText = `${turnPrefix}${turnPlayer.order}순서(${turnPlayer.name}) 감옥 수감 중 (더블 시 탈출 · 남은 기회 ${turnPlayer.jailTurns}턴)`;
    } else {
        const buffTags = [];
        if (turnPlayer.nextRollDouble) buffTags.push('확정 더블');
        if (turnPlayer.nextRollTriple || (typeof isRouletteTripleDice === 'function' && isRouletteTripleDice())) buffTags.push('주사위 3개');
        if (typeof isRouletteReverseMove === 'function' && isRouletteReverseMove()) buffTags.push('역주행');
        const buffStr = buffTags.length > 0 ? ` [${buffTags.join(', ')}]` : '';
        banner.innerText = `${turnPrefix}${turnPlayer.order}순서(${turnPlayer.name}) 턴${buffStr}${myTurn ? ' · 주사위를 굴려주세요' : ' · AI 턴 진행 중'}`;
    }

    if (turnPlayer.pendingDoor) {
        rollBtn.innerText = '어디로든 문 이동하기';
        rollBtn.classList.add('door-mode');
    } else if (turnPlayer.jailTurns > 0) {
        rollBtn.innerText = `탈출 주사위 굴리기 (${turnPlayer.jailTurns}턴 남음)`;
    } else {
        rollBtn.innerText = myTurn ? '주사위 굴리기' : `${turnPlayer.name} 진행 중`;
    }

    rollBtn.disabled = isBusy || isGameOver || !myTurn;
}

function renderOpponentSlot(opp) {
    if (!opp) {
        return `<div class="opponent-slot empty-slot" aria-hidden="true"></div>`;
    }

    const passives = Array.isArray(opp.passives) ? opp.passives : [];
    const holds = Array.isArray(opp.holds) ? opp.holds : [];
    const isTurn = !opp.bankrupted && opp.order === currentTurnOrder;

    const passivesHtml = passives.length > 0
        ? passives.map((p) => `<span class="passive-mini-tag" title="${p.name}: ${p.desc}">${p.name}</span>`).join('')
        : `<span class="empty-aug-hint">장착된 패시브 없음</span>`;

    const secretHoldsHtml = holds.length > 0
        ? holds.map((aug) => `
            <div class="secret-aug-chip ${aug.tier}" title="${AUGMENT_TIER_LABEL[aug.tier]} 보유 증강 (비공개)">?</div>
        `).join('')
        : `<span class="empty-aug-hint">보유 카드 없음</span>`;

    const statusBadges = [];
    if (opp.bankrupted) statusBadges.push(`<span class="status-tag-pill bankrupt">파산 탈락</span>`);
    if (opp.jailTurns > 0) statusBadges.push(`<span class="status-tag-pill">감옥 ${opp.jailTurns}</span>`);
    if (opp.pendingDoor) statusBadges.push(`<span class="status-tag-pill door">문 대기</span>`);
    if (opp.barrierCount > 0) statusBadges.push(`<span class="status-tag-pill shield">결계 ${opp.barrierCount}</span>`);
    if (opp.reviveCoins > 0) statusBadges.push(`<span class="status-tag-pill shield">부활코인 ${opp.reviveCoins}</span>`);

    return `
        <div class="opponent-slot">
            <article class="opponent-card ${isTurn ? 'active-turn' : ''} ${opp.bankrupted ? 'bankrupted' : ''}" style="border-left: 8px solid ${opp.colorHex};">
                <div class="player-header-row">
                    <div class="player-identity">
                        <span class="pawn-badge" style="background:${opp.colorHex};">${opp.order}</span>
                        <span class="player-name-text">${opp.name}</span>
                        ${statusBadges.join('')}
                    </div>
                    <span class="order-pill">${opp.order}순서</span>
                </div>
                <div class="money-box">
                    <span class="money-label">보유 자금</span>
                    <span class="money-value">${opp.bankrupted ? '파산 탈락' : `${(opp.money || 0).toLocaleString()}만`}</span>
                </div>
                <div class="opp-aug-section">
                    <div class="secret-augments-row">
                        <span class="secret-aug-label">패시브(${passives.length}/2):</span>
                        ${passivesHtml}
                    </div>
                    <div class="secret-augments-row">
                        <span class="secret-aug-label">보유(${holds.length}/4):</span>
                        ${secretHoldsHtml}
                    </div>
                </div>
            </article>
        </div>
    `;
}

function renderSidePanels(players) {
    if (!Array.isArray(players) || players.length === 0) return;
    const turnPlayer = getCurrentTurnPlayer();
    const me = players.find((p) => !p.isBot) || players[0];
    const opponents = players.filter((p) => p !== me).slice(0, 3);

    const myBadge = document.getElementById('my-pawn-badge');
    if (myBadge) {
        myBadge.style.background = me.colorHex;
        myBadge.innerText = me.order;
    }

    const statusTags = [];
    if (me.bankrupted) statusTags.push('파산 탈락');
    if (me.jailTurns > 0) statusTags.push(`감옥 ${me.jailTurns}턴`);
    if (me.pendingDoor) statusTags.push('문 대기');
    if (me.barrierCount > 0) statusTags.push(`결계 ${me.barrierCount}회`);
    if (me.reviveCoins > 0) statusTags.push(`부활코인 ${me.reviveCoins}개`);
    const statusSuffix = statusTags.length > 0 ? ` [${statusTags.join(', ')}]` : '';

    const myCardEl = document.getElementById('my-profile-card');
    if (myCardEl) {
        myCardEl.style.borderColor = me.colorHex;
        myCardEl.classList.toggle('bankrupted', !!me.bankrupted);
    }

    const myNameEl = document.getElementById('my-name-display');
    const myOrderEl = document.getElementById('my-order-display');
    const myMoneyEl = document.getElementById('my-money-display');
    if (myNameEl) myNameEl.innerText = `${me.name}${statusSuffix}`;
    if (myOrderEl) myOrderEl.innerText = `${me.order}순서`;
    if (myMoneyEl) myMoneyEl.innerText = me.bankrupted ? '파산 탈락' : `${(me.money || 0).toLocaleString()}만`;

    const slotOwner = turnPlayer || me;
    const slotPassives = Array.isArray(slotOwner.passives) ? slotOwner.passives : [];
    const slotHolds = Array.isArray(slotOwner.holds) ? slotOwner.holds : [];
    const canUseMyHolds = !isBotPlayer(slotOwner) && !isBusy && !isGameOver;
    const myAugListEl = document.getElementById('my-augments-list');
    const myAugCountEl = document.getElementById('my-aug-count');
    if (myAugCountEl) {
        myAugCountEl.innerText = `${slotOwner.name} · 패시브 ${slotPassives.length}/${MAX_PASSIVES} · 보유 ${slotHolds.length}/${MAX_HOLDS}`;
    }

    if (myAugListEl) {
        let html = typeof getRouletteStatusSummaryHtml === 'function' ? getRouletteStatusSummaryHtml() : '';
        html += `<div class="aug-sub-title">🛡️ 패시브 슬롯 (${slotPassives.length}/${MAX_PASSIVES})</div>`;
        if (slotPassives.length === 0) {
            html += `<div class="empty-aug-hint" style="padding:4px 6px;">장착된 패시브 증강이 없습니다.</div>`;
        } else {
            html += slotPassives.map((aug) => `
                <div class="my-aug-card ${aug.tier}">
                    <div class="my-aug-top">
                        <span class="my-aug-name">${aug.name}</span>
                        <div class="my-aug-badges">
                            <span class="my-aug-tier-tag">${AUGMENT_TIER_LABEL[aug.tier]} · 패시브</span>
                        </div>
                    </div>
                    <div class="my-aug-desc">${aug.desc}</div>
                </div>
            `).join('');
        }

        html += `<div class="aug-sub-title" style="margin-top:4px;">🃏 보유 카드 (${slotHolds.length}/${MAX_HOLDS})</div>`;
        if (slotHolds.length === 0) {
            html += `<div class="empty-aug-hint" style="padding:4px 6px;">보유 중인 증강 카드가 없습니다.</div>`;
        } else {
            html += slotHolds.map((aug, idx) => `
                <div class="my-aug-card ${aug.tier}">
                    <div class="my-aug-top">
                        <span class="my-aug-name">${aug.name}</span>
                        <div class="my-aug-badges">
                            <span class="my-aug-tier-tag">${AUGMENT_TIER_LABEL[aug.tier]}</span>
                            <button type="button" class="use-hold-btn" ${canUseMyHolds ? '' : 'disabled'} onclick="useHoldAugment(${idx})">사용</button>
                        </div>
                    </div>
                    <div class="my-aug-desc">${aug.desc}</div>
                </div>
            `).join('');
        }

        myAugListEl.innerHTML = html;
    }

    const fixedSlotsHtml = [0, 1, 2]
        .map((slotIdx) => renderOpponentSlot(opponents[slotIdx] || null))
        .join('');

    const oppContainer = document.getElementById('opponents-container');
    if (oppContainer) {
        oppContainer.innerHTML = `
            <div class="panel-section-title">AI 상대 플레이어 (${opponents.length}/3명)</div>
            <div class="opponents-cards-wrap">
                ${fixedSlotsHtml}
            </div>
        `;
    }

    updateTurnBanner();
}

renderSidePanels(gamePlayers);

const modalEl = document.getElementById('tile-modal');
const modalTitleEl = document.getElementById('modal-title');
const modalDescEl = document.getElementById('modal-desc');
const modalActionsEl = document.getElementById('modal-actions');
const doorTileGridEl = document.getElementById('door-tile-grid');
const augChoiceGridEl = document.getElementById('aug-choice-grid');

function closeTileModal() {
    modalEl.classList.remove('open');
    doorTileGridEl.style.display = 'none';
    doorTileGridEl.innerHTML = '';
    augChoiceGridEl.style.display = 'none';
    augChoiceGridEl.innerHTML = '';
    modalActionsEl.innerHTML = '';
}

function openTileModal({ title, desc, actions = [], doorTiles = null, augChoices = null }) {
    modalTitleEl.innerText = title;
    modalDescEl.innerText = desc;
    doorTileGridEl.innerHTML = '';
    augChoiceGridEl.innerHTML = '';
    modalActionsEl.innerHTML = '';

    if (Array.isArray(augChoices)) {
        augChoiceGridEl.style.display = 'grid';
        augChoices.forEach((aug) => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = `aug-choice-card ${aug.tier}`;
            card.innerHTML = `
                <div class="aug-choice-header">
                    <span class="aug-choice-title">${aug.name}</span>
                    <span class="aug-type-pill">${AUGMENT_KIND_LABEL[aug.kind]}</span>
                </div>
                <div class="aug-choice-body">${aug.desc}</div>
            `;
            card.addEventListener('click', () => {
                playSfx('playAugmentSelect');
                aug.onSelect(aug);
            });
            augChoiceGridEl.appendChild(card);
        });
    } else {
        augChoiceGridEl.style.display = 'none';
    }

    if (Array.isArray(doorTiles)) {
        doorTileGridEl.style.display = 'grid';
        doorTiles.forEach((t) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'door-tile-btn';
            const titleText = t.city || t.label.replace('\n', ' ') || `(${t.x},${t.y})`;
            btn.innerText = `${t.index + 1}. ${titleText}`;
            btn.addEventListener('click', () => {
                playSfx('playClick');
                t.onSelect(t);
            });
            doorTileGridEl.appendChild(btn);
        });
    } else {
        doorTileGridEl.style.display = 'none';
    }

    actions.forEach((act) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `modal-btn ${act.variant || 'primary'}`;
        btn.innerText = act.label;
        btn.addEventListener('click', () => {
            playSfx('playClick');
            closeTileModal();
            if (act.onClick) act.onClick();
        });
        modalActionsEl.appendChild(btn);
    });

    modalEl.classList.add('open');
    scheduleBotModalAction({ actions, doorTiles, augChoices });
}

function returnToLobby() {
    playSfx('playClick');
    window.location.href = 'index.html';
}

const CORNERS = {
    START:    { x: 0, y: 0, cornerKey: 'start',    label: '출발',       color: 0x2ecc71, border: 0x1e8449 },
    DOOR:     { x: 0, y: 8, cornerKey: 'door',     label: '어디로든문', color: 0xd6eaf8, border: 0x2980b9 },
    ROULETTE: { x: 8, y: 8, cornerKey: 'roulette', label: '카오스룰렛', color: 0x2c3e50, border: 0x8e44ad },
    JAIL:     { x: 8, y: 0, cornerKey: 'jail',     label: '감옥',       color: 0xe5e7e9, border: 0x2c3e50 }
};

const AUGMENT_TILES = {
    '6,0': { tier: 'silver', label: '실버\n증강', border: 0x95a5a6, textColor: '#2c3e50' },
    '8,3': { tier: 'silver', label: '실버\n증강', border: 0x95a5a6, textColor: '#2c3e50' },
    '0,7': { tier: 'silver', label: '실버\n증강', border: 0x95a5a6, textColor: '#2c3e50' },
    '8,5': { tier: 'gold',   label: '골드\n증강', border: 0xd4ac0d, textColor: '#6e5200' },
    '4,8': { tier: 'gold',   label: '골드\n증강', border: 0xd4ac0d, textColor: '#6e5200' },
    '0,3': { tier: 'prism',  label: '프리즘\n증강', border: 0xff69b4, textColor: '#6c1d45' }
};

const PROPERTY_TILES = {
    '1,0': { city: '방콕',       landmark: '왓아룬',     icon: 'wat_arun',     baseColor: 0xfdebd0, baseBorder: 0xe67e22, price: 40 },
    '2,0': { city: '하노이',     landmark: '하롱베이',   icon: 'halong_rock',  baseColor: 0xd4efdf, baseBorder: 0x27ae60, price: 47 },
    '3,0': { city: '마닐라',     landmark: '인트라무로스', icon: 'fort_arch',    baseColor: 0xfdebd0, baseBorder: 0xe67e22, price: 52 },
    '4,0': { city: '자카르타',   landmark: '모나스',     icon: 'monas_tower',  baseColor: 0xfadbd8, baseBorder: 0xe74c3c, price: 61 },
    '5,0': { city: '쿠알라',     landmark: '페트로나스', icon: 'twin_towers',  baseColor: 0xd6eaf8, baseBorder: 0x2980b9, price: 67 },
    '7,0': { city: '도쿄',       landmark: '도쿄타워',   icon: 'tokyo_tower',  baseColor: 0xfadbd8, baseBorder: 0xe74c3c, price: 76 },

    '8,1': { city: '베이징',     landmark: '자금성',     icon: 'palace_gate',  baseColor: 0xf9e79f, baseBorder: 0xd4ac0d, price: 82 },
    '8,2': { city: '타이베이',   landmark: '타이베이101', icon: 'taipei_101',   baseColor: 0xd6eaf8, baseBorder: 0x2980b9, price: 91 },
    '8,4': { city: '싱가포르',   landmark: '마리나베이', icon: 'marina_bay',   baseColor: 0xd4efdf, baseBorder: 0x27ae60, price: 96 },
    '8,6': { city: '홍콩',       landmark: '빅토리아피크', icon: 'peak_tower',   baseColor: 0xe8daef, baseBorder: 0x8e44ad, price: 105 },
    '8,7': { city: '시드니',     landmark: '오페라하우스', icon: 'opera_house',  baseColor: 0xd6eaf8, baseBorder: 0x2980b9, price: 112 },

    '7,8': { city: '카이로',     landmark: '피라미드',   icon: 'pyramid',      baseColor: 0xf9e79f, baseBorder: 0xd4ac0d, price: 118 },
    '6,8': { city: '두바이',     landmark: '부르즈할리파', icon: 'burj_spire',   baseColor: 0xfdebd0, baseBorder: 0xe67e22, price: 127 },
    '5,8': { city: '이스탄불',   landmark: '블루모스크', icon: 'mosque_dome',  baseColor: 0xd6eaf8, baseBorder: 0x2980b9, price: 132 },
    '3,8': { city: '파리',       landmark: '에펠탑',     icon: 'eiffel_tower', baseColor: 0xfadbd8, baseBorder: 0xe74c3c, price: 141 },
    '2,8': { city: '로마',       landmark: '콜로세움',   icon: 'colosseum',    baseColor: 0xfdebd0, baseBorder: 0xe67e22, price: 149 },
    '1,8': { city: '런던',       landmark: '빅벤',       icon: 'big_ben',      baseColor: 0xe8daef, baseBorder: 0x8e44ad, price: 155 },

    '0,6': { city: '바르셀로나', landmark: '사그라다',   icon: 'sagrada',      baseColor: 0xf9e79f, baseBorder: 0xd4ac0d, price: 163 },
    '0,5': { city: '마드리드',   landmark: '왕궁',       icon: 'royal_palace', baseColor: 0xfadbd8, baseBorder: 0xe74c3c, price: 171 },
    '0,4': { city: '뉴욕',       landmark: '자유의여신', icon: 'liberty',      baseColor: 0xd4efdf, baseBorder: 0x27ae60, price: 177 },
    '0,2': { city: '리우',       landmark: '예수상',     icon: 'christ_statue',baseColor: 0xd6eaf8, baseBorder: 0x2980b9, price: 185 },
    '0,1': { city: '멕시코시티', landmark: '소칼로',     icon: 'aztec_step',   baseColor: 0xd4efdf, baseBorder: 0x27ae60, price: 193 }
};

function buildOuterTiles32() {
    const tiles = [];
    for (let x = 0; x <= 8; x++) tiles.push({ index: tiles.length, x, y: 0 });
    for (let y = 1; y <= 8; y++) tiles.push({ index: tiles.length, x: 8, y });
    for (let x = 7; x >= 0; x--) tiles.push({ index: tiles.length, x, y: 8 });
    for (let y = 7; y >= 1; y--) tiles.push({ index: tiles.length, x: 0, y });

    return tiles.map((tile) => {
        if (tile.x === 0 && tile.y === 0) return { ...tile, type: 'corner', ...CORNERS.START };
        if (tile.x === 0 && tile.y === 8) return { ...tile, type: 'corner', ...CORNERS.DOOR };
        if (tile.x === 8 && tile.y === 8) return { ...tile, type: 'corner', ...CORNERS.ROULETTE };
        if (tile.x === 8 && tile.y === 0) return { ...tile, type: 'corner', ...CORNERS.JAIL };

        const key = `${tile.x},${tile.y}`;
        const aug = AUGMENT_TILES[key];
        if (aug) {
            return { ...tile, type: 'augment', ...aug };
        }

        const prop = PROPERTY_TILES[key];
        if (prop) {
            return {
                ...tile,
                type: 'property',
                ...prop,
                color: prop.baseColor,
                border: prop.baseBorder,
                ownerId: null,
                ownerColorPhaser: null,
                festivalMult: 1
            };
        }

        return {
            ...tile,
            type: 'normal',
            label: key,
            color: 0xfef9e7,
            border: 0xd4ac0d,
            textColor: '#7f8c8d'
        };
    });
}

function blendColorWithWhite(hexColor, whiteRatio = 0.72) {
    const r = (hexColor >> 16) & 0xff;
    const g = (hexColor >> 8) & 0xff;
    const b = hexColor & 0xff;
    const nr = Math.round(r + (255 - r) * whiteRatio);
    const ng = Math.round(g + (255 - g) * whiteRatio);
    const nb = Math.round(b + (255 - b) * whiteRatio);
    return (nr << 16) | (ng << 8) | nb;
}

function drawStartLeftArrow(scene, cx, arrowY, cellSize) {
    const g = scene.add.graphics();
    const s = (v) => v * (cellSize / 78);

    const shaftHalfLen = s(12);
    const shaftH = s(3.6);
    const headW = s(7);
    const headH = s(6.5);

    g.fillStyle(0xffffff, 1);
    g.fillTriangle(
        cx - shaftHalfLen - headW, arrowY,
        cx - shaftHalfLen, arrowY - headH,
        cx - shaftHalfLen, arrowY + headH
    );
    g.fillRoundedRect(cx - shaftHalfLen, arrowY - shaftH / 2, shaftHalfLen + s(10), shaftH, s(1.5));

    g.lineStyle(s(1.4), 0x1e8449, 1);
    g.strokeTriangle(
        cx - shaftHalfLen - headW, arrowY,
        cx - shaftHalfLen, arrowY - headH,
        cx - shaftHalfLen, arrowY + headH
    );
}

function drawCornerGraphic(scene, cornerKey, cx, cy, cellSize) {
    const g = scene.add.graphics();
    const s = (v) => v * (cellSize / 78);

    if (cornerKey === 'jail') {
        const w = s(40);
        const h = s(36);

        g.fillStyle(0x1c2833, 1);
        g.fillRoundedRect(cx - w / 2, cy - h / 2, w, h, s(4));

        g.fillStyle(0x7f8c8d, 1);
        g.fillRect(cx - w / 2, cy - h / 2, w, s(4));
        g.fillRect(cx - w / 2, cy + h / 2 - s(4), w, s(4));

        const barCount = 5;
        for (let i = 0; i < barCount; i++) {
            const bx = cx - w / 2 + s(4) + i * ((w - s(8)) / (barCount - 1)) - s(1.8);
            g.fillStyle(i % 2 === 0 ? 0xd5dbdb : 0xa6acaf, 1);
            g.fillRect(bx, cy - h / 2, s(3.6), h);
        }

        g.fillStyle(0x566573, 1);
        g.fillRect(cx - w / 2 + s(2), cy - s(1.5), w - s(4), s(3));
        g.fillStyle(0xf1c40f, 1);
        g.fillRoundedRect(cx - s(4.5), cy - s(3.5), s(9), s(8), s(2));
        g.fillStyle(0x2c3e50, 1);
        g.fillCircle(cx, cy + s(0.5), s(1.5));

        g.lineStyle(s(2.4), 0x2c3e50, 1);
        g.strokeRoundedRect(cx - w / 2, cy - h / 2, w, h, s(4));
    } else if (cornerKey === 'roulette') {
        const r = s(20);
        const sliceColors = [0xe74c3c, 0xf1c40f, 0x2ecc71, 0x3498db, 0x9b59b6, 0xe67e22, 0x1abc9c, 0xff69b4];
        const step = (Math.PI * 2) / sliceColors.length;

        sliceColors.forEach((col, i) => {
            g.fillStyle(col, 1);
            g.beginPath();
            g.moveTo(cx, cy);
            g.arc(cx, cy, r, i * step, (i + 1) * step, false);
            g.closePath();
            g.fillPath();
        });

        g.lineStyle(s(2.2), 0xffffff, 1);
        g.strokeCircle(cx, cy, r);
        g.fillStyle(0xf1c40f, 1);
        g.fillCircle(cx, cy, s(5.2));
        g.lineStyle(s(1.6), 0x2c3e50, 1);
        g.strokeCircle(cx, cy, s(5.2));

        g.fillStyle(0xffeb3b, 1);
        g.fillTriangle(cx, cy - r + s(4), cx - s(4.5), cy - r - s(4), cx + s(4.5), cy - r - s(4));
        g.lineStyle(s(1.4), 0xc0392b, 1);
        g.strokeTriangle(cx, cy - r + s(4), cx - s(4.5), cy - r - s(4), cx + s(4.5), cy - r - s(4));
    } else if (cornerKey === 'door') {
        const w = s(28);
        const h = s(38);
        g.fillStyle(0xff69b4, 1);
        g.fillRoundedRect(cx - w / 2 - s(2.5), cy - h / 2 - s(2), w + s(5), h + s(4), s(4));
        g.fillStyle(0xff85c0, 1);
        g.fillRect(cx - w / 2, cy - h / 2 + s(1), w, h - s(2));
        g.lineStyle(s(1.6), 0xc2185b, 1);
        g.strokeRect(cx - w / 2 + s(3.5), cy - h / 2 + s(4.5), w - s(7), h * 0.35);
        g.strokeRect(cx - w / 2 + s(3.5), cy + s(2.5), w - s(7), h * 0.35);
        g.fillStyle(0xf1c40f, 1);
        g.fillCircle(cx + w / 2 - s(5.5), cy + s(1), s(2.8));
        g.lineStyle(s(1.1), 0xb7950b, 1);
        g.strokeCircle(cx + w / 2 - s(5.5), cy + s(1), s(2.8));
    }
}

function drawSparkleStar(g, x, y, radius, color, alpha = 1) {
    g.fillStyle(color, alpha);
    g.beginPath();
    g.moveTo(x, y - radius);
    g.lineTo(x + radius * 0.28, y - radius * 0.28);
    g.lineTo(x + radius, y);
    g.lineTo(x + radius * 0.28, y + radius * 0.28);
    g.lineTo(x, y + radius);
    g.lineTo(x - radius * 0.28, y + radius * 0.28);
    g.lineTo(x - radius, y);
    g.lineTo(x - radius * 0.28, y - radius * 0.28);
    g.closePath();
    g.fillPath();
}

function renderShinyAugmentTile(scene, tile, pos, cellSize) {
    const x = pos.left + 2;
    const y = pos.top + 2;
    const w = cellSize - 4;
    const h = cellSize - 4;

    const base = scene.add.graphics();

    if (tile.tier === 'silver') {
        base.fillGradientStyle(0xf8f9f9, 0xd5dbdb, 0xbdc3c7, 0xeaf2f8, 1);
        base.fillRoundedRect(x, y, w, h, 7);

        base.fillStyle(0xffffff, 0.55);
        base.beginPath();
        base.moveTo(x + w * 0.15, y);
        base.lineTo(x + w * 0.45, y);
        base.lineTo(x, y + h * 0.45);
        base.lineTo(x, y + h * 0.15);
        base.closePath();
        base.fillPath();
    } else if (tile.tier === 'gold') {
        base.fillGradientStyle(0xfff59d, 0xfbc02d, 0xf57f17, 0xffe082, 1);
        base.fillRoundedRect(x, y, w, h, 7);

        base.fillStyle(0xffffff, 0.5);
        base.beginPath();
        base.moveTo(x + w * 0.2, y);
        base.lineTo(x + w * 0.52, y);
        base.lineTo(x, y + h * 0.52);
        base.lineTo(x, y + h * 0.2);
        base.closePath();
        base.fillPath();
    } else if (tile.tier === 'prism') {
        base.fillGradientStyle(0xffb6d9, 0xff69b4, 0xf8bbd0, 0xd7bde2, 1);
        base.fillRoundedRect(x, y, w, h, 7);

        base.fillStyle(0xfff0f6, 0.65);
        base.beginPath();
        base.moveTo(x + w * 0.12, y);
        base.lineTo(x + w * 0.48, y);
        base.lineTo(x, y + h * 0.48);
        base.lineTo(x, y + h * 0.12);
        base.closePath();
        base.fillPath();

        base.fillStyle(0xe0f7fa, 0.45);
        base.fillCircle(x + w * 0.78, y + h * 0.78, w * 0.18);
    }

    base.lineStyle(2.8, tile.border, 1);
    base.strokeRoundedRect(x, y, w, h, 7);

    const starColor = 0xffffff;
    const spots = [
        { sx: x + w * 0.22, sy: y + h * 0.22, r: 5.2, delay: 0 },
        { sx: x + w * 0.80, sy: y + h * 0.26, r: 4.2, delay: 350 },
        { sx: x + w * 0.76, sy: y + h * 0.80, r: 5.0, delay: 700 }
    ];

    spots.forEach((sp) => {
        const star = scene.add.graphics();
        drawSparkleStar(star, sp.sx, sp.sy, sp.r, starColor, 1);
        star.setAlpha(0.25);

        scene.tweens.add({
            targets: star,
            alpha: { from: 0.2, to: 1 },
            duration: 650,
            yoyo: true,
            repeat: -1,
            delay: sp.delay,
            ease: 'Sine.easeInOut'
        });
    });

    scene.add.text(pos.centerX, pos.centerY, tile.label, {
        fontFamily: 'Jua',
        fontSize: '14px',
        color: tile.textColor,
        align: 'center',
        lineHeight: 15,
        stroke: '#ffffff',
        strokeThickness: 2.5
    }).setOrigin(0.5);
}

function drawOwnedLandmarkGraphic(scene, iconKey, cx, cy, ownerColorPhaser, scale = 1) {
    const g = scene.add.graphics();
    const s = (v) => v * scale;
    const c = ownerColorPhaser;
    const dark = 0x2c3e50;
    const white = 0xffffff;

    switch (iconKey) {
        case 'eiffel_tower':
            g.fillStyle(c, 1);
            g.fillTriangle(cx, cy - s(10.5), cx - s(7.2), cy + s(7.5), cx + s(7.2), cy + s(7.5));
            g.fillStyle(0xe8f8f5, 1);
            g.fillTriangle(cx, cy - s(2.5), cx - s(2.8), cy + s(7.5), cx + s(2.8), cy + s(7.5));
            g.lineStyle(1.6 * scale, white, 0.9);
            g.lineBetween(cx - s(4.8), cy + s(1), cx + s(4.8), cy + s(1));
            g.lineBetween(cx - s(6.2), cy + s(4.5), cx + s(6.2), cy + s(4.5));
            break;
        case 'tokyo_tower':
            g.fillStyle(c, 1);
            g.fillTriangle(cx, cy - s(11), cx - s(6.8), cy + s(7.5), cx + s(6.8), cy + s(7.5));
            g.fillStyle(white, 1);
            g.fillRect(cx - s(4.2), cy - s(3.8), s(8.4), s(2.1));
            g.fillRect(cx - s(5.6), cy + s(2.2), s(11.2), s(2.1));
            break;
        case 'liberty':
            g.fillStyle(dark, 0.8);
            g.fillRect(cx - s(5.2), cy + s(3), s(10.4), s(4.5));
            g.fillStyle(c, 1);
            g.fillRect(cx - s(2.8), cy - s(4.5), s(5.6), s(7.5));
            g.fillCircle(cx, cy - s(6.8), s(2.6));
            g.lineStyle(2 * scale, c, 1);
            g.lineBetween(cx + s(2.8), cy - s(3.5), cx + s(5.5), cy - s(9));
            g.fillStyle(white, 1);
            g.fillCircle(cx + s(5.5), cy - s(9.8), s(1.8));
            break;
        case 'big_ben':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(3.8), cy - s(4.2), s(7.6), s(11.7));
            g.fillTriangle(cx, cy - s(10.8), cx - s(4.8), cy - s(4.2), cx + s(4.8), cy - s(4.2));
            g.fillStyle(white, 1);
            g.fillCircle(cx, cy - s(1.2), s(2.2));
            g.lineStyle(1.2 * scale, dark, 1);
            g.strokeCircle(cx, cy - s(1.2), s(2.2));
            break;
        case 'colosseum':
            g.fillStyle(c, 1);
            g.fillRoundedRect(cx - s(8.4), cy - s(4.8), s(16.8), s(12.3), s(3));
            g.fillStyle(white, 0.85);
            g.fillRect(cx - s(5.6), cy - s(1.4), s(2.2), s(4.4));
            g.fillRect(cx - s(1.1), cy - s(1.4), s(2.2), s(4.4));
            g.fillRect(cx + s(3.4), cy - s(1.4), s(2.2), s(4.4));
            break;
        case 'pyramid':
            g.fillStyle(c, 1);
            g.fillTriangle(cx - s(1), cy - s(9.2), cx - s(9.5), cy + s(7.5), cx + s(3.5), cy + s(7.5));
            g.fillStyle(dark, 0.35);
            g.fillTriangle(cx - s(1), cy - s(9.2), cx + s(3.5), cy + s(7.5), cx + s(9.5), cy + s(7.5));
            break;
        case 'burj_spire':
            g.fillStyle(c, 1);
            g.fillTriangle(cx, cy - s(11.5), cx - s(4.8), cy + s(7.5), cx + s(4.8), cy + s(7.5));
            g.lineStyle(1.6 * scale, white, 0.85);
            g.lineBetween(cx, cy - s(11.5), cx, cy + s(7.5));
            break;
        case 'mosque_dome':
            g.fillStyle(c, 1);
            g.fillCircle(cx, cy - s(1.4), s(5.8));
            g.fillRect(cx - s(7.2), cy - s(1.4), s(14.4), s(8.9));
            g.fillRect(cx - s(9.2), cy - s(7.5), s(2.2), s(15));
            g.fillRect(cx + s(7.0), cy - s(7.5), s(2.2), s(15));
            break;
        case 'opera_house':
            g.fillStyle(c, 1);
            g.fillTriangle(cx - s(8.2), cy + s(6.5), cx - s(2.6), cy - s(7.5), cx + s(1.4), cy + s(6.5));
            g.fillTriangle(cx - s(1.8), cy + s(6.5), cx + s(3.8), cy - s(5.2), cx + s(8.4), cy + s(6.5));
            g.lineStyle(1.4 * scale, white, 0.9);
            g.strokeTriangle(cx - s(8.2), cy + s(6.5), cx - s(2.6), cy - s(7.5), cx + s(1.4), cy + s(6.5));
            break;
        case 'twin_towers':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(6.8), cy - s(7.5), s(4.4), s(15));
            g.fillRect(cx + s(2.4), cy - s(7.5), s(4.4), s(15));
            g.lineStyle(2 * scale, white, 0.95);
            g.lineBetween(cx - s(2.4), cy - s(0.5), cx + s(2.4), cy - s(0.5));
            break;
        case 'taipei_101':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(4.0), cy - s(9.8), s(8.0), s(17.3));
            g.lineStyle(1.6 * scale, white, 0.9);
            g.lineBetween(cx - s(4.0), cy - s(3.5), cx + s(4.0), cy - s(3.5));
            g.lineBetween(cx - s(4.0), cy + s(2.2), cx + s(4.0), cy + s(2.2));
            break;
        case 'marina_bay':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(6.4), cy - s(2.8), s(2.8), s(10.3));
            g.fillRect(cx - s(1.4), cy - s(2.8), s(2.8), s(10.3));
            g.fillRect(cx + s(3.6), cy - s(2.8), s(2.8), s(10.3));
            g.fillRoundedRect(cx - s(9.2), cy - s(6.4), s(18.4), s(3.6), s(2));
            break;
        case 'palace_gate':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(7.2), cy - s(2.2), s(14.4), s(9.7));
            g.fillTriangle(cx, cy - s(9.2), cx - s(8.8), cy - s(2.2), cx + s(8.8), cy - s(2.2));
            g.fillStyle(dark, 0.75);
            g.fillRect(cx - s(2.2), cy + s(2.2), s(4.4), s(5.3));
            break;
        case 'sagrada':
            g.fillStyle(c, 1);
            g.fillTriangle(cx - s(5.2), cy - s(9.5), cx - s(7.8), cy + s(7.5), cx - s(2.6), cy + s(7.5));
            g.fillTriangle(cx + s(5.2), cy - s(9.5), cx + s(2.6), cy + s(7.5), cx + s(7.8), cy + s(7.5));
            g.fillRect(cx - s(2.5), cy - s(3.8), s(5.0), s(11.3));
            break;
        case 'royal_palace':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(8.2), cy - s(2.8), s(16.4), s(10.3));
            g.fillTriangle(cx, cy - s(9.2), cx - s(5.6), cy - s(2.8), cx + s(5.6), cy - s(2.8));
            g.fillStyle(white, 0.85);
            g.fillRect(cx - s(5.5), cy + s(0.5), s(2.2), s(3.5));
            g.fillRect(cx + s(3.3), cy + s(0.5), s(2.2), s(3.5));
            break;
        case 'christ_statue':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(2.2), cy - s(6.0), s(4.4), s(13.5));
            g.lineStyle(2.6 * scale, c, 1);
            g.lineBetween(cx - s(8.4), cy - s(3.4), cx + s(8.4), cy - s(3.4));
            g.fillCircle(cx, cy - s(8.0), s(2.2));
            break;
        case 'aztec_step':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(9.0), cy + s(3.8), s(18.0), s(3.7));
            g.fillRect(cx - s(7.0), cy + s(0.2), s(14.0), s(3.6));
            g.fillRect(cx - s(4.8), cy - s(3.4), s(9.6), s(3.6));
            g.fillRect(cx - s(2.4), cy - s(7.0), s(4.8), s(3.6));
            break;
        case 'wat_arun':
            g.fillStyle(c, 1);
            g.fillTriangle(cx, cy - s(11.0), cx - s(6.8), cy + s(7.5), cx + s(6.8), cy + s(7.5));
            g.fillStyle(white, 0.9);
            g.fillCircle(cx, cy - s(1.2), s(2.3));
            break;
        case 'halong_rock':
            g.fillStyle(c, 1);
            g.fillTriangle(cx - s(5.2), cy - s(8.5), cx - s(8.8), cy + s(7.5), cx - s(1.0), cy + s(7.5));
            g.fillTriangle(cx + s(4.6), cy - s(6.0), cx + s(1.0), cy + s(7.5), cx + s(8.8), cy + s(7.5));
            break;
        case 'fort_arch':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(8.0), cy - s(4.5), s(16.0), s(12.0));
            g.fillStyle(dark, 0.8);
            g.fillRect(cx - s(3.0), cy + s(1.5), s(6.0), s(6.0));
            break;
        case 'monas_tower':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(2.6), cy - s(6.2), s(5.2), s(13.7));
            g.fillStyle(white, 1);
            g.fillCircle(cx, cy - s(8.6), s(2.5));
            break;
        case 'peak_tower':
        default:
            g.fillStyle(c, 1);
            g.fillTriangle(cx, cy - s(10.5), cx - s(7.2), cy + s(7.5), cx + s(7.2), cy + s(7.5));
            g.fillStyle(white, 0.9);
            g.fillCircle(cx, cy - s(0.8), s(2.4));
            break;
    }

    return g;
}

class ChaosBoardScene extends Phaser.Scene {
    constructor() {
        super({ key: 'ChaosBoardScene' });
        this.tiles32 = [];
        this.cellSize = 60;
        this.padding = 12;
        this.pawnContainers = new Map();
        this.pawnLayer = null;
        this.landmarkLayer = null;
        this.carpetLayer = null;
        this.propertyDynamicLayer = null;
    }

    toPixel(x, y) {
        const col = 8 - x;
        const row = 8 - y;
        return {
            left: this.padding + col * this.cellSize,
            top: this.padding + row * this.cellSize,
            centerX: this.padding + (col + 0.5) * this.cellSize,
            centerY: this.padding + (row + 0.5) * this.cellSize
        };
    }

    getPawnSlotOffset(slotIndex, totalInTile) {
        if (totalInTile <= 1) return { dx: 0, dy: 0 };
        const spread = this.cellSize * 0.21;
        const offsets = [
            { dx: -spread, dy: -spread },
            { dx:  spread, dy: -spread },
            { dx: -spread, dy:  spread },
            { dx:  spread, dy:  spread }
        ];
        return offsets[slotIndex % offsets.length];
    }

    getPawnWorldPosition(player, overrideTileIndex = null) {
        const idx = overrideTileIndex !== null ? overrideTileIndex : (player.tileIndex || 0);
        const tile = this.tiles32[idx] || this.tiles32[0];
        const basePos = this.toPixel(tile.x, tile.y);

        const sameTilePlayers = gamePlayers.filter((p) => !p.bankrupted && (p.tileIndex || 0) === idx);
        const slotIdx = Math.max(0, sameTilePlayers.findIndex((p) => p.id === player.id));
        const offset = this.getPawnSlotOffset(slotIdx, sameTilePlayers.length);

        return {
            x: basePos.centerX + offset.dx,
            y: basePos.centerY + offset.dy
        };
    }

    rebuildRedCarpets() {
        if (!this.carpetLayer) return;
        this.carpetLayer.removeAll(true);

        redCarpetTiles.forEach((ownerId, tileIdx) => {
            const tile = this.tiles32[tileIdx];
            if (!tile) return;
            const owner = getPlayerById(ownerId);
            if (!owner || owner.bankrupted) return;
            const carpetColor = owner.colorPhaser;

            const pos = this.toPixel(tile.x, tile.y);
            const pad = 3;
            const x = pos.left + pad;
            const y = pos.top + pad;
            const w = this.cellSize - pad * 2;
            const h = this.cellSize - pad * 2;

            const g = this.add.graphics();
            g.fillStyle(carpetColor, 0.34);
            g.fillRoundedRect(x, y, w, h, 7);

            g.fillStyle(carpetColor, 0.22);
            g.fillRect(x + w * 0.16, y + 2, w * 0.68, h - 4);

            g.lineStyle(3, carpetColor, 0.98);
            g.strokeRoundedRect(x, y, w, h, 7);
            g.lineStyle(1.5, 0xffffff, 0.85);
            g.strokeRoundedRect(x + 2.5, y + 2.5, w - 5, h - 5, 5);

            this.carpetLayer.add(g);

            const badge = this.add.text(pos.left + 6, pos.top + 4, 'VIP', {
                fontFamily: 'Jua',
                fontSize: '10px',
                color: '#ffffff',
                backgroundColor: owner.colorHex,
                padding: { x: 3, y: 1 }
            }).setOrigin(0, 0);
            this.carpetLayer.add(badge);
        });
    }

    createMultiplierSignboard(tile, pos, multiplier, lineMonopolized = false) {
        const signContainer = this.add.container(pos.left + this.cellSize - 3, pos.top + 3);
        const signW = Math.max(30, Math.min(44, this.cellSize * 0.54));
        const signH = 16;

        const g = this.add.graphics();
        const isHighMult = multiplier >= 4;
        const fillMain = lineMonopolized ? 0x00bcd4 : (isHighMult ? 0xe74c3c : 0xf1c40f);
        const borderMain = lineMonopolized ? 0x006064 : (isHighMult ? 0x922b21 : 0xd35400);
        const glowColor = lineMonopolized ? 0x84ffff : 0xfff176;

        g.fillStyle(glowColor, 0.6);
        g.fillRoundedRect(-signW - 3, -2, signW + 6, signH + 4, 7);

        g.fillStyle(fillMain, 1);
        g.fillRoundedRect(-signW, 0, signW, signH, 5);
        g.lineStyle(2, borderMain, 1);
        g.strokeRoundedRect(-signW, 0, signW, signH, 5);

        const sparkle = this.add.graphics();
        drawSparkleStar(sparkle, -signW + 3, 2, 4.8, 0xffffff, 1);

        const multText = this.add.text(-signW / 2, signH / 2, `x${multiplier}`, {
            fontFamily: 'Jua',
            fontSize: '12px',
            color: (isHighMult || lineMonopolized) ? '#ffffff' : '#1f2d3d',
            stroke: (isHighMult || lineMonopolized) ? '#1a252f' : '#ffffff',
            strokeThickness: 2
        }).setOrigin(0.5);

        signContainer.add([g, sparkle, multText]);

        this.tweens.add({
            targets: signContainer,
            scaleX: { from: 0.96, to: 1.14 },
            scaleY: { from: 0.96, to: 1.14 },
            duration: 560,
            yoyo: true,
            repeat: -1,
            ease: 'Sine.easeInOut'
        });

        this.tweens.add({
            targets: sparkle,
            alpha: { from: 0.2, to: 1 },
            duration: 400,
            yoyo: true,
            repeat: -1,
            ease: 'Sine.easeInOut'
        });

        return signContainer;
    }

    drawLineMonopolyHighlight(tile, pos, ownerColorPhaser) {
        const g = this.add.graphics();
        const x = pos.left + 2;
        const y = pos.top + 2;
        const w = this.cellSize - 4;
        const h = this.cellSize - 4;

        g.lineStyle(3.2, 0x00e5ff, 0.95);
        g.strokeRoundedRect(x, y, w, h, 7);

        g.fillStyle(0x00e5ff, 0.22);
        if (tile.y === 0) {
            g.fillRect(x, y + h - 6, w, 5);
        } else if (tile.x === 8) {
            g.fillRect(x + 1, y, 5, h);
        } else if (tile.y === 8) {
            g.fillRect(x, y + 1, w, 5);
        } else if (tile.x === 0) {
            g.fillRect(x + w - 6, y, 5, h);
        }

        const star = this.add.graphics();
        drawSparkleStar(star, pos.left + 8, pos.top + 8, 5, ownerColorPhaser || 0x00e5ff, 1);
        this.tweens.add({
            targets: star,
            alpha: { from: 0.25, to: 1 },
            scaleX: { from: 0.85, to: 1.25 },
            scaleY: { from: 0.85, to: 1.25 },
            duration: 500,
            yoyo: true,
            repeat: -1,
            ease: 'Sine.easeInOut'
        });

        return [g, star];
    }

    rebuildPropertyVisuals() {
        if (this.landmarkLayer) this.landmarkLayer.removeAll(true);
        if (this.propertyDynamicLayer) this.propertyDynamicLayer.removeAll(true);

        const iconScale = Math.max(0.95, this.cellSize / 64);

        this.tiles32.forEach((tile) => {
            if (tile.type !== 'property') return;
            const pos = this.toPixel(tile.x, tile.y);
            const rawOwner = tile.ownerId ? getPlayerById(tile.ownerId) : null;
            const owner = (rawOwner && !rawOwner.bankrupted) ? rawOwner : null;

            if (!owner && tile.ownerId) {
                tile.ownerId = null;
                tile.ownerColorPhaser = null;
            }

            if (owner) {
                tile.ownerColorPhaser = owner.colorPhaser;
                tile.color = blendColorWithWhite(owner.colorPhaser, 0.72);
                tile.border = owner.colorPhaser;
            } else {
                tile.color = tile.baseColor;
                tile.border = tile.baseBorder;
            }

            if (this.propertyDynamicLayer) {
                const bgPatch = this.add.graphics();
                bgPatch.fillStyle(tile.color, 1);
                bgPatch.fillRoundedRect(pos.left + 1.5, pos.top + 1.5, this.cellSize - 3, this.cellSize - 3, 6);
                bgPatch.lineStyle(owner ? 3.0 : 2.2, tile.border, 1);
                bgPatch.strokeRoundedRect(pos.left + 1.5, pos.top + 1.5, this.cellSize - 3, this.cellSize - 3, 6);
                this.propertyDynamicLayer.add(bgPatch);

                const landmarkTxt = this.add.text(pos.centerX, pos.top + this.cellSize * 0.50, tile.landmark, {
                    fontFamily: 'Jua',
                    fontSize: '9.5px',
                    color: '#34495e'
                }).setOrigin(0.5);
                this.propertyDynamicLayer.add(landmarkTxt);

                const cityTxt = this.add.text(pos.centerX, pos.top + this.cellSize * 0.70, tile.city, {
                    fontFamily: 'Jua',
                    fontSize: '14.5px',
                    color: '#1f2d3d'
                }).setOrigin(0.5);
                this.propertyDynamicLayer.add(cityTxt);
            }

            if (owner && tile.ownerColorPhaser && this.landmarkLayer) {
                const lx = pos.centerX;
                const ly = pos.top + this.cellSize * 0.22;
                const g = drawOwnedLandmarkGraphic(this, tile.icon, lx, ly, tile.ownerColorPhaser, iconScale);
                g.setDepth(26);
                this.landmarkLayer.add(g);
            }

            if (this.propertyDynamicLayer) {
                const isOwned = !!owner;
                const displayPrice = getPropertyPurchasePrice(tile);
                const bottomValue = isOwned ? calculatePropertyToll(tile, owner) : displayPrice;
                const bottomText = this.add.text(pos.centerX, pos.top + this.cellSize * 0.88, `${bottomValue}만`, {
                    fontFamily: 'Jua',
                    fontSize: isOwned ? '11.5px' : '10.5px',
                    color: isOwned ? '#c0392b' : '#7f8c8d',
                    stroke: isOwned ? '#ffffff' : undefined,
                    strokeThickness: isOwned ? 2 : 0
                }).setOrigin(0.5);
                this.propertyDynamicLayer.add(bottomText);

                if (isOwned && owner) {
                    const { multiplier, lineMonopolized } = getPropertyMultiplierBreakdown(tile, owner);
                    if (lineMonopolized) {
                        const monoObjs = this.drawLineMonopolyHighlight(tile, pos, owner.colorPhaser);
                        monoObjs.forEach((obj) => this.propertyDynamicLayer.add(obj));
                    }
                    if (multiplier > 1) {
                        const sign = this.createMultiplierSignboard(tile, pos, multiplier, lineMonopolized);
                        this.propertyDynamicLayer.add(sign);
                    }
                }
            }
        });
    }

    rebuildOwnedLandmarks() {
        this.rebuildPropertyVisuals();
    }

    createPawnVisual(player) {
        const radius = Math.max(10, Math.min(15, this.cellSize * 0.19));
        const container = this.add.container(0, 0);

        const barrierAura = this.add.graphics();
        barrierAura.fillStyle(0x76ff03, 0.22);
        barrierAura.fillCircle(0, 0, radius + 7);
        barrierAura.lineStyle(2.4, 0x00e676, 0.95);
        barrierAura.strokeCircle(0, 0, radius + 6);
        barrierAura.lineStyle(2, 0xffffff, 0.9);
        barrierAura.beginPath();
        barrierAura.arc(0, 0, radius + 9, 0, Math.PI * 0.65, false);
        barrierAura.strokePath();
        barrierAura.beginPath();
        barrierAura.arc(0, 0, radius + 9, Math.PI, Math.PI * 1.65, false);
        barrierAura.strokePath();
        barrierAura.setVisible(player.barrierCount > 0);

        if (player.barrierCount > 0) {
            this.tweens.add({
                targets: barrierAura,
                angle: 360,
                duration: 2400,
                repeat: -1,
                ease: 'Linear'
            });
            this.tweens.add({
                targets: barrierAura,
                scaleX: { from: 0.95, to: 1.12 },
                scaleY: { from: 0.95, to: 1.12 },
                duration: 650,
                yoyo: true,
                repeat: -1,
                ease: 'Sine.easeInOut'
            });
        }

        const shadow = this.add.graphics();
        shadow.fillStyle(0x000000, 0.25);
        shadow.fillEllipse(0, radius * 0.72, radius * 1.7, radius * 0.85);

        const body = this.add.graphics();
        body.fillStyle(player.colorPhaser, 1);
        body.fillCircle(0, 0, radius);
        body.lineStyle(2.5, 0xffffff, 1);
        body.strokeCircle(0, 0, radius);
        body.lineStyle(1.4, 0x2c3e50, 0.55);
        body.strokeCircle(0, 0, radius + 1.2);

        const shine = this.add.graphics();
        shine.fillStyle(0xffffff, 0.42);
        shine.fillCircle(-radius * 0.32, -radius * 0.32, radius * 0.28);

        const orderLabel = this.add.text(0, 0, String(player.order), {
            fontFamily: 'Jua',
            fontSize: `${Math.max(11, Math.round(radius * 1.05))}px`,
            color: '#ffffff',
            stroke: '#2c3e50',
            strokeThickness: 2.5
        }).setOrigin(0.5);

        container.add([barrierAura, shadow, body, shine, orderLabel]);
        container.setDepth(30 + player.order);
        return container;
    }

    rebuildPawns() {
        if (!this.pawnLayer) return;
        this.pawnLayer.removeAll(true);
        this.pawnContainers.clear();

        gamePlayers.forEach((player) => {
            if (player.bankrupted) return;
            const container = this.createPawnVisual(player);
            const pos = this.getPawnWorldPosition(player);
            container.setPosition(pos.x, pos.y);
            this.pawnLayer.add(container);
            this.pawnContainers.set(player.id, container);
        });
    }

    refreshAllPawnPositions() {
        this.rebuildPawns();
    }

    movePlayerClockwise(player, steps, onComplete) {
        if (player.bankrupted) {
            if (onComplete) onComplete({ salaryReceived: 0, carpetRobbed: 0 });
            return;
        }
        const container = this.pawnContainers.get(player.id);
        if (!container || steps <= 0) {
            if (onComplete) onComplete({ salaryReceived: 0, carpetRobbed: 0 });
            return;
        }

        const reverse = typeof isRouletteReverseMove === 'function' ? isRouletteReverseMove() : false;
        const delta = reverse ? -1 : 1;

        const isVipMover = hasPassive(player, 'p_vip');
        if (isVipMover) {
            redCarpetTiles.forEach((ownerId, idx) => {
                if (ownerId === player.id) redCarpetTiles.delete(idx);
            });
            redCarpetTiles.set(player.tileIndex || 0, player.id);
            this.rebuildRedCarpets();
        }

        let remaining = steps;
        let salaryReceived = 0;
        let carpetRobbed = 0;

        const stepOnce = () => {
            if (remaining <= 0) {
                const finalIdx = player.tileIndex || 0;
                if (!isVipMover && redCarpetTiles.has(finalIdx)) {
                    const vipOwnerId = redCarpetTiles.get(finalIdx);
                    if (vipOwnerId && vipOwnerId !== player.id) {
                        const vipOwner = getPlayerById(vipOwnerId);
                        const stolen = Math.min(player.money, 100);
                        if (stolen > 0 && vipOwner && !vipOwner.bankrupted) {
                            player.money -= stolen;
                            vipOwner.money += stolen;
                            carpetRobbed += stolen;
                            playSfx('playTollPay');
                            renderSidePanels(gamePlayers);
                        }
                    }
                }
                this.refreshAllPawnPositions();
                if (onComplete) onComplete({ salaryReceived, carpetRobbed });
                return;
            }

            const prevIndex = player.tileIndex || 0;
            const len = this.tiles32.length;
            const nextIndex = ((prevIndex + delta) % len + len) % len;

            if (nextIndex === 0) {
                const sal = getPlayerSalary(player);
                player.money += sal;
                salaryReceived += sal;
                playSfx('playCoinGain');
                renderSidePanels(gamePlayers);
            } else {
                playSfx('playStepHop');
            }

            player.tileIndex = nextIndex;
            remaining -= 1;

            if (isVipMover) {
                redCarpetTiles.set(nextIndex, player.id);
                this.rebuildRedCarpets();
            }

            const targetTile = this.tiles32[nextIndex];
            const basePos = this.toPixel(targetTile.x, targetTile.y);
            const sameTilePlayers = gamePlayers.filter((p) => !p.bankrupted && (p.tileIndex || 0) === nextIndex);
            const slotIdx = Math.max(0, sameTilePlayers.findIndex((p) => p.id === player.id));
            const offset = this.getPawnSlotOffset(slotIdx, sameTilePlayers.length);

            const destX = basePos.centerX + offset.dx;
            const destY = basePos.centerY + offset.dy;

            this.tweens.add({
                targets: container,
                x: destX,
                y: destY - 10,
                scaleX: 1.16,
                scaleY: 1.16,
                duration: 90,
                ease: 'Quad.easeOut',
                onComplete: () => {
                    this.tweens.add({
                        targets: container,
                        x: destX,
                        y: destY,
                        scaleX: 1,
                        scaleY: 1,
                        duration: 90,
                        ease: 'Bounce.easeOut',
                        onComplete: stepOnce
                    });
                }
            });
        };

        stepOnce();
    }

    teleportPlayerToTile(player, targetIndex, { grantLapSalary = true } = {}, onComplete) {
        if (player.bankrupted) {
            if (onComplete) onComplete({ salaryReceived: 0 });
            return;
        }
        const container = this.pawnContainers.get(player.id);
        const safeIndex = ((targetIndex % this.tiles32.length) + this.tiles32.length) % this.tiles32.length;
        let salaryReceived = 0;

        if (grantLapSalary && safeIndex < (player.tileIndex || 0)) {
            const sal = getPlayerSalary(player);
            player.money += sal;
            salaryReceived += sal;
            playSfx('playCoinGain');
            renderSidePanels(gamePlayers);
        }

        player.tileIndex = safeIndex;
        const pos = this.getPawnWorldPosition(player);

        if (!container) {
            if (onComplete) onComplete({ salaryReceived });
            return;
        }

        this.tweens.add({
            targets: container,
            x: pos.x,
            y: pos.y - 18,
            scaleX: 1.22,
            scaleY: 1.22,
            duration: 180,
            ease: 'Quad.easeOut',
            onComplete: () => {
                this.tweens.add({
                    targets: container,
                    x: pos.x,
                    y: pos.y,
                    scaleX: 1,
                    scaleY: 1,
                    duration: 180,
                    ease: 'Bounce.easeOut',
                    onComplete: () => {
                        this.refreshAllPawnPositions();
                        if (onComplete) onComplete({ salaryReceived });
                    }
                });
            }
        });
    }

    runInitialRouletteIfNeeded() {
        if (typeof rouletteStartedOnGameStart !== 'undefined' && !rouletteStartedOnGameStart) {
            rouletteStartedOnGameStart = true;
            isBusy = true;
            updateTurnBanner('게임 시작 룰렛 추첨 중...');
            triggerRouletteSpin('game_start', getCurrentTurnPlayer(), () => {
                isBusy = false;
                renderSidePanels(gamePlayers);
                updateTurnBanner();
                triggerBotTurnIfNeeded();
            });
        } else {
            isBusy = false;
            renderSidePanels(gamePlayers);
            updateTurnBanner();
            triggerBotTurnIfNeeded();
        }
    }

    create() {
        activeBoardScene = this;
        const size = this.scale.width;
        this.padding = 12;
        const boardSize = size - this.padding * 2;
        this.cellSize = boardSize / 9;

        const bg = this.add.graphics();
        bg.fillStyle(0xfffaf0, 1);
        bg.fillRoundedRect(this.padding - 6, this.padding - 6, boardSize + 12, boardSize + 12, 16);
        bg.lineStyle(3.5, 0xf39c12, 1);
        bg.strokeRoundedRect(this.padding - 6, this.padding - 6, boardSize + 12, boardSize + 12, 16);

        const innerX = this.padding + this.cellSize;
        const innerY = this.padding + this.cellSize;
        const innerSize = this.cellSize * 7;
        const centerBg = this.add.graphics();
        centerBg.fillStyle(0xe8f8f5, 0.94);
        centerBg.fillRoundedRect(innerX + 2, innerY + 2, innerSize - 4, innerSize - 4, 12);
        centerBg.lineStyle(2, 0xa3e4d7, 1);
        centerBg.strokeRoundedRect(innerX + 2, innerY + 2, innerSize - 4, innerSize - 4, 12);

        this.add.text(size / 2, size / 2 - 16, 'CHAOS MARBLE', {
            fontFamily: 'Jua',
            fontSize: '36px',
            color: '#16a085'
        }).setOrigin(0.5);

        this.add.text(size / 2, size / 2 + 18, '도파민 폭발 파티 보드게임 (AI 1인 모드)', {
            fontFamily: 'Jua',
            fontSize: '18px',
            color: '#566573'
        }).setOrigin(0.5);

        this.tiles32 = buildOuterTiles32();

        this.tiles32.forEach((tile) => {
            const pos = this.toPixel(tile.x, tile.y);
            const isCorner = tile.type === 'corner';
            const isAugment = tile.type === 'augment';
            const isProperty = tile.type === 'property';

            if (isAugment) {
                renderShinyAugmentTile(this, tile, pos, this.cellSize);
                return;
            }

            const g = this.add.graphics();
            g.fillStyle(tile.color, 1);
            g.fillRoundedRect(pos.left + 1.5, pos.top + 1.5, this.cellSize - 3, this.cellSize - 3, isCorner ? 9 : 6);
            g.lineStyle(isCorner ? 3.2 : isProperty ? 2.2 : 1.6, tile.border, 1);
            g.strokeRoundedRect(pos.left + 1.5, pos.top + 1.5, this.cellSize - 3, this.cellSize - 3, isCorner ? 9 : 6);

            if (isCorner) {
                if (tile.cornerKey === 'start') {
                    this.add.text(pos.centerX, pos.centerY - 5, tile.label, {
                        fontFamily: 'Jua',
                        fontSize: '20px',
                        color: '#ffffff',
                        align: 'center',
                        stroke: '#2c3e50',
                        strokeThickness: 3.5
                    }).setOrigin(0.5);

                    drawStartLeftArrow(this, pos.centerX, pos.top + this.cellSize * 0.77, this.cellSize);
                } else {
                    drawCornerGraphic(this, tile.cornerKey, pos.centerX, pos.top + this.cellSize * 0.42, this.cellSize);

                    const labelColor = tile.cornerKey === 'roulette' ? '#ffffff' : '#2c3e50';
                    const strokeColor = tile.cornerKey === 'roulette' ? '#2c3e50' : '#ffffff';

                    this.add.text(pos.centerX, pos.top + this.cellSize * 0.82, tile.label, {
                        fontFamily: 'Jua',
                        fontSize: '10.5px',
                        color: labelColor,
                        align: 'center',
                        stroke: strokeColor,
                        strokeThickness: 2
                    }).setOrigin(0.5);
                }
            }
        });

        this.carpetLayer = this.add.layer();
        this.carpetLayer.setDepth(15);
        this.rebuildRedCarpets();

        this.propertyDynamicLayer = this.add.layer();
        this.propertyDynamicLayer.setDepth(20);

        this.landmarkLayer = this.add.layer();
        this.landmarkLayer.setDepth(26);

        this.rebuildPropertyVisuals();

        this.pawnLayer = this.add.layer();
        this.pawnLayer.setDepth(30);
        this.rebuildPawns();

        this.time.delayedCall(120, () => {
            this.runInitialRouletteIfNeeded();
        });
    }
}

function sendPlayerToJail(targetPlayer) {
    if (!targetPlayer || targetPlayer.bankrupted) return;
    const jailIdx = activeBoardScene.tiles32.findIndex((t) => t.cornerKey === 'jail');
    targetPlayer.jailTurns = 2;
    targetPlayer.pendingDoor = false;
    targetPlayer.consecutiveDoubles = 0;
    playSfx('playJailAlarm');
    if (jailIdx >= 0) {
        activeBoardScene.teleportPlayerToTile(targetPlayer, jailIdx, { grantLapSalary: false });
    }
}

function tryBlockNegativeEffect(targetPlayer, attackerName, effectLabel) {
    if (!targetPlayer || targetPlayer.bankrupted) return null;
    if (targetPlayer.barrierCount > 0) {
        targetPlayer.barrierCount -= 1;
        renderSidePanels(gamePlayers);
        if (activeBoardScene) activeBoardScene.rebuildPawns();
        return `${targetPlayer.name}님의 [빛의 결계]가 ${attackerName}의 [${effectLabel}] 효과를 막아냈습니다! (남은 결계 ${targetPlayer.barrierCount}회)`;
    }
    const shieldIdx = (targetPlayer.holds || []).findIndex((h) => h.id === 's_shield');
    if (shieldIdx >= 0) {
        targetPlayer.holds.splice(shieldIdx, 1);
        renderSidePanels(gamePlayers);
        return `${targetPlayer.name}님의 [방어막] 카드가 발동해 ${attackerName}의 [${effectLabel}] 효과를 무효화했습니다!`;
    }
    return null;
}

function isMiracleAvailableInPool() {
    if (miracleSelectedInGame) return false;
    const alreadyHeld = gamePlayers.some((p) => !p.bankrupted && (p.holds || []).some((h) => h.id === 'p_miracle'));
    return !alreadyHeld;
}

function pickWeightedAugment(candidates) {
    const totalWeight = candidates.reduce((acc, item) => acc + (item.weight ?? 1), 0);
    let r = Math.random() * totalWeight;
    for (const item of candidates) {
        r -= (item.weight ?? 1);
        if (r <= 0) return { ...item };
    }
    return { ...candidates[candidates.length - 1] };
}

function drawTwoAugments(player, tier, excludeIds = []) {
    const pool = AUGMENT_POOL[tier] || AUGMENT_POOL.silver;
    const equippedPassiveIds = new Set((player.passives || []).map((p) => p.id));
    const miracleBlocked = !isMiracleAvailableInPool();

    let candidates = pool.filter((a) => {
        if (excludeIds.includes(a.id)) return false;
        if (a.kind === 'passive' && equippedPassiveIds.has(a.id)) return false;
        if (a.id === 'p_miracle' && miracleBlocked) return false;
        return true;
    });

    if (candidates.length < 2) {
        candidates = pool.filter((a) => {
            if (a.kind === 'passive' && equippedPassiveIds.has(a.id)) return false;
            if (a.id === 'p_miracle' && miracleBlocked) return false;
            return true;
        });
    }

    const picked = [];
    const working = [...candidates];
    while (picked.length < 2 && working.length > 0) {
        const chosen = pickWeightedAugment(working);
        picked.push(chosen);
        const idx = working.findIndex((w) => w.id === chosen.id);
        if (idx >= 0) working.splice(idx, 1);
    }
    return picked;
}

function openAugmentSelectionModal(player, tier, onDone, rerollsLeft = null) {
    player.holds = Array.isArray(player.holds) ? player.holds : [];
    player.passives = Array.isArray(player.passives) ? player.passives : [];

    const rerollIdx = player.holds.findIndex((h) => h.id === 's_reroll');
    const availableRerolls = rerollsLeft !== null
        ? rerollsLeft
        : (rerollIdx >= 0 ? 2 : 0);

    const choices = drawTwoAugments(player, tier);

    const actions = [];
    if (availableRerolls > 0) {
        actions.push({
            label: `증강 리롤 (${availableRerolls}회 남음)`,
            variant: 'warning',
            onClick: () => {
                if (rerollsLeft === null && rerollIdx >= 0) {
                    player.holds.splice(rerollIdx, 1);
                    renderSidePanels(gamePlayers);
                }
                openAugmentSelectionModal(player, tier, onDone, availableRerolls - 1);
            }
        });
    }

    openTileModal({
        title: `✨ ${AUGMENT_TIER_LABEL[tier]} 증강 선택`,
        desc: `${player.name}님, 두 가지 ${AUGMENT_TIER_LABEL[tier]} 증강 중 하나를 선택하세요.`,
        augChoices: choices.map((aug) => ({
            ...aug,
            onSelect: (chosenAug) => {
                closeTileModal();
                applyChosenAugment(player, chosenAug, onDone);
            }
        })),
        actions
    });
}

function applyChosenAugment(player, aug, onDone) {
    player.holds = Array.isArray(player.holds) ? player.holds : [];
    player.passives = Array.isArray(player.passives) ? player.passives : [];

    if (aug.id === 'p_miracle') {
        miracleSelectedInGame = true;
    }

    if (aug.kind === 'instant') {
        executeInstantAugment(player, aug, onDone);
        return;
    }

    if (aug.kind === 'passive') {
        if (player.passives.length < MAX_PASSIVES) {
            player.passives.push(aug);
            renderSidePanels(gamePlayers);
            if (activeBoardScene) activeBoardScene.rebuildPropertyVisuals();
            openTileModal({
                title: `🛡️ 패시브 장착: ${aug.name}`,
                desc: `[${aug.name}] 패시브가 슬롯에 등록되었습니다. (${player.passives.length}/${MAX_PASSIVES})`,
                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
            });
        } else {
            openSlotOverflowModal(player, 'passive', aug, onDone);
        }
        return;
    }

    if (aug.kind === 'hold') {
        if (player.holds.length < MAX_HOLDS) {
            player.holds.push(aug);
            renderSidePanels(gamePlayers);
            openTileModal({
                title: `🃏 보유 카드 획득: ${aug.name}`,
                desc: `[${aug.name}] 카드가 보관함에 추가되었습니다. (${player.holds.length}/${MAX_HOLDS})`,
                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
            });
        } else {
            openSlotOverflowModal(player, 'hold', aug, onDone);
        }
    }
}

function openSlotOverflowModal(player, slotType, newAug, onDone) {
    const list = slotType === 'passive' ? player.passives : player.holds;
    const label = slotType === 'passive' ? '패시브(최대 2개)' : '보유 카드(최대 4개)';

    const actions = list.map((existing, idx) => ({
        label: `버리기: ${existing.name}`,
        variant: 'danger',
        onClick: () => {
            list.splice(idx, 1, newAug);
            renderSidePanels(gamePlayers);
            if (activeBoardScene) activeBoardScene.rebuildPropertyVisuals();
            openTileModal({
                title: '🔄 증강 교체 완료',
                desc: `[${existing.name}]을(를) 버리고 [${newAug.name}]을(를) 장착했습니다.`,
                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
            });
        }
    }));

    actions.push({
        label: `선택한 [${newAug.name}] 포기`,
        variant: 'secondary',
        onClick: onDone
    });

    openTileModal({
        title: `⚠️ ${label} 슬롯 가득 참`,
        desc: `이미 ${label}가 가득 찼습니다.\n기존 증강 하나를 버리고 [${newAug.name}]을(를) 가져오거나, 선택한 증강을 포기하세요.`,
        actions
    });
}

function executeInstantAugment(player, aug, onDone) {
    const opponents = getAlivePlayers().filter((p) => p.id !== player.id);

    switch (aug.id) {
        case 's_relief': {
            player.money += 60;
            playSfx('playCoinGain');
            renderSidePanels(gamePlayers);
            openTileModal({
                title: '💰 재난 지원금 발동!',
                desc: `${player.name}님이 즉시 60만 원을 획득했습니다.`,
                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
            });
            return;
        }

        case 's_pickpocket': {
            let totalStolen = 0;
            const logs = [];
            opponents.forEach((opp) => {
                const blocked = tryBlockNegativeEffect(opp, player.name, '소매치기');
                if (blocked) {
                    logs.push(blocked);
                } else {
                    const amt = Math.min(opp.money, 20);
                    opp.money -= amt;
                    totalStolen += amt;
                    logs.push(`${opp.name}에게서 ${amt}만 원 강탈`);
                    const bankRes = evaluateBankruptcyOrMiracle(opp);
                    if (bankRes.note) logs.push(bankRes.note.trim());
                }
            });
            player.money += totalStolen;
            if (totalStolen > 0) playSfx('playCoinGain');
            renderSidePanels(gamePlayers);
            openTileModal({
                title: '🥷 소매치기 발동!',
                desc: `총 ${totalStolen}만 원을 훔쳐왔습니다.\n${logs.join('\n')}`,
                actions: [{ label: '확인', variant: 'primary', onClick: () => { if (!checkWinnerIfSingleSurvivor()) onDone(); } }]
            });
            return;
        }

        case 's_doraemon': {
            const doorIdx = activeBoardScene.tiles32.findIndex((t) => t.cornerKey === 'door');
            activeBoardScene.teleportPlayerToTile(player, doorIdx, { grantLapSalary: true }, () => {
                player.pendingDoor = true;
                renderSidePanels(gamePlayers);
                openTileModal({
                    title: '🚪 도라에몽! 발동!',
                    desc: `${player.name}님이 즉시 어디로든 문으로 이동했습니다.\n다음 본인 턴에 원하는 칸으로 이동할 수 있습니다.`,
                    actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                });
            });
            return;
        }

        case 's_arrest': {
            openTileModal({
                title: '🚔 체포 대상 선택',
                desc: '감옥으로 보낼 상대 플레이어 1명을 선택하세요.',
                actions: opponents.map((opp) => ({
                    label: `${opp.name} 체포`,
                    variant: 'danger',
                    onClick: () => {
                        const blocked = tryBlockNegativeEffect(opp, player.name, '체포');
                        if (blocked) {
                            openTileModal({
                                title: '🛡️ 방어 성공!',
                                desc: blocked,
                                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                            });
                            return;
                        }
                        sendPlayerToJail(opp);
                        renderSidePanels(gamePlayers);
                        openTileModal({
                            title: '🔒 체포 완료!',
                            desc: `${opp.name}님이 감옥으로 이송되었습니다.`,
                            actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                        });
                    }
                }))
            });
            return;
        }

        case 'g_roulette': {
            if (typeof triggerRouletteSpin === 'function') {
                triggerRouletteSpin('roulette_ticket', player, onDone);
            } else {
                openTileModal({
                    title: '🎰 룰렛 티켓 발동!',
                    desc: '카오스 룰렛을 1회 발동합니다.',
                    actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                });
            }
            return;
        }

        case 'g_summon': {
            const bestProp = getMostExpensiveOwnedProperty(player);
            if (!bestProp) {
                player.money += 80;
                playSfx('playCoinGain');
                renderSidePanels(gamePlayers);
                openTileModal({
                    title: '📣 강제 소환 (대체 보상)',
                    desc: `${player.name}님이 소유한 땅이 없어 대신 80만 원을 획득했습니다.`,
                    actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                });
                return;
            }

            openTileModal({
                title: `📣 강제 소환 → [${bestProp.city}]`,
                desc: `내 소유 최고가 땅 [${bestProp.city}]로 소환할 상대를 선택하세요.`,
                actions: opponents.map((opp) => ({
                    label: `${opp.name} 소환`,
                    variant: 'danger',
                    onClick: () => {
                        const blocked = tryBlockNegativeEffect(opp, player.name, '강제 소환');
                        if (blocked) {
                            openTileModal({
                                title: '🛡️ 방어 성공!',
                                desc: blocked,
                                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                            });
                            return;
                        }
                        activeBoardScene.teleportPlayerToTile(opp, bestProp.index, { grantLapSalary: false }, () => {
                            const toll = calculatePropertyToll(bestProp, player);
                            const paid = Math.min(opp.money, toll);
                            opp.money -= paid;
                            player.money += paid;
                            if (paid > 0) playSfx('playTollPay');
                            const bankRes = evaluateBankruptcyOrMiracle(opp);
                            renderSidePanels(gamePlayers);
                            openTileModal({
                                title: '💸 강제 소환 & 통행료 징수!',
                                desc: `${opp.name}님이 [${bestProp.city}]로 소환되어 통행료 ${paid}만 원을 지불했습니다!${bankRes.note}`,
                                actions: [{ label: '확인', variant: 'primary', onClick: () => { if (!checkWinnerIfSingleSurvivor()) onDone(); } }]
                            });
                        });
                    }
                }))
            });
            return;
        }

        case 'g_red_btn': {
            const oppProps = activeBoardScene.tiles32.filter((t) => {
                if (t.type !== 'property' || !t.ownerId || t.ownerId === player.id) return false;
                const owner = getPlayerById(t.ownerId);
                return owner && !owner.bankrupted;
            });
            if (oppProps.length === 0) {
                player.money += 80;
                playSfx('playCoinGain');
                renderSidePanels(gamePlayers);
                openTileModal({
                    title: '🚨 레드 버튼 (대체 보상)',
                    desc: '상대방이 소유한 땅이 없어 대신 80만 원을 획득했습니다.',
                    actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                });
                return;
            }

            openTileModal({
                title: '🚨 레드 버튼 · 강제 매각',
                desc: '강제로 매각(소유권 초기화)할 상대 땅을 선택하세요.',
                doorTiles: oppProps.map((prop) => {
                    const owner = getPlayerById(prop.ownerId);
                    return {
                        ...prop,
                        label: `${prop.city} (${owner ? owner.name : '상대'})`,
                        onSelect: (chosenProp) => {
                            closeTileModal();
                            const ownerObj = getPlayerById(chosenProp.ownerId);
                            const blocked = ownerObj ? tryBlockNegativeEffect(ownerObj, player.name, '레드 버튼') : null;
                            if (blocked) {
                                openTileModal({
                                    title: '🛡️ 방어 성공!',
                                    desc: blocked,
                                    actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                                });
                                return;
                            }
                            chosenProp.ownerId = null;
                            chosenProp.ownerColorPhaser = null;
                            chosenProp.color = chosenProp.baseColor;
                            chosenProp.border = chosenProp.baseBorder;
                            chosenProp.festivalMult = 1;
                            playSfx('playTollPay');
                            activeBoardScene.rebuildPropertyVisuals();
                            renderSidePanels(gamePlayers);
                            openTileModal({
                                title: '💥 강제 매각 완료!',
                                desc: `[${chosenProp.city}]의 소유권이 초기화되어 빈 땅이 되었습니다.`,
                                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                            });
                        }
                    };
                })
            });
            return;
        }

        case 'p_jail_relay': {
            openTileModal({
                title: '⛓️ 감옥 릴레이 시작',
                desc: '첫 번째로 감옥에 보낼 상대를 선택하세요.\n탈출할 때마다 다음 순서 플레이어가 연쇄로 감옥에 갇힙니다.',
                actions: opponents.map((opp) => ({
                    label: `${opp.name} 수감`,
                    variant: 'danger',
                    onClick: () => {
                        const blocked = tryBlockNegativeEffect(opp, player.name, '감옥 릴레이');
                        if (blocked) {
                            openTileModal({
                                title: '🛡️ 방어 성공!',
                                desc: blocked,
                                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                            });
                            return;
                        }
                        opp.jailRelayLeft = Math.max(0, opponents.length - 1);
                        sendPlayerToJail(opp);
                        renderSidePanels(gamePlayers);
                        openTileModal({
                            title: '⛓️ 감옥 릴레이 발동!',
                            desc: `${opp.name}님이 감옥에 갇혔습니다! 탈출 시 다음 순서 플레이어가 연쇄 수감됩니다.`,
                            actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                        });
                    }
                }))
            });
            return;
        }

        case 'p_transfer_magic': {
            const bestProp = getMostExpensiveOwnedProperty(player);
            if (!bestProp) {
                player.money += 150;
                playSfx('playCoinGain');
                renderSidePanels(gamePlayers);
                openTileModal({
                    title: '🌀 전이 마법 (대체 보상)',
                    desc: `${player.name}님이 소유한 땅이 없어 전이 마법 대신 150만 원을 획득했습니다.`,
                    actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
                });
                return;
            }

            const logs = [];
            const toll = calculatePropertyToll(bestProp, player);

            opponents.forEach((opp) => {
                const blocked = tryBlockNegativeEffect(opp, player.name, '전이 마법');
                if (blocked) {
                    logs.push(blocked);
                    return;
                }
                activeBoardScene.teleportPlayerToTile(opp, bestProp.index, { grantLapSalary: false });
                const paid = Math.min(opp.money, toll);
                opp.money -= paid;
                player.money += paid;
                logs.push(`${opp.name} 소환 → 통행료 ${paid}만 원 징수`);
                const bankRes = evaluateBankruptcyOrMiracle(opp);
                if (bankRes.note) logs.push(bankRes.note.trim());
            });

            playSfx('playTollPay');
            renderSidePanels(gamePlayers);
            openTileModal({
                title: `🌀 전이 마법 발동! → [${bestProp.city}]`,
                desc: `모든 상대 플레이어를 내 최고가 땅 [${bestProp.city}]로 강제 소환했습니다!\n\n${logs.join('\n')}`,
                actions: [{ label: '확인', variant: 'primary', onClick: () => { if (!checkWinnerIfSingleSurvivor()) onDone(); } }]
            });
            return;
        }

        default:
            onDone();
    }
}

function useHoldAugment(holdIndex) {
    if (isBusy || isGameOver || !isMyTurnNow()) return;
    playSfx('playClick');
    const player = getCurrentTurnPlayer();
    player.holds = Array.isArray(player.holds) ? player.holds : [];
    const aug = player.holds[holdIndex];
    if (!aug) return;

    switch (aug.id) {
        case 's_bail': {
            if (player.jailTurns <= 0) {
                openTileModal({
                    title: '안내',
                    desc: '감옥에 갇혀 있을 때만 사용할 수 있는 카드입니다.',
                    actions: [{ label: '확인', variant: 'secondary' }]
                });
                return;
            }
            player.holds.splice(holdIndex, 1);
            player.jailTurns = 0;
            triggerJailRelayIfNeeded(player);
            playSfx('playAugmentSelect');
            renderSidePanels(gamePlayers);
            openTileModal({
                title: '🔓 보석금 사용!',
                desc: `${player.name}님이 즉시 감옥에서 탈출했습니다! 이제 주사위를 굴릴 수 있습니다.`,
                actions: [{ label: '확인', variant: 'primary' }]
            });
            return;
        }

        case 'g_triple': {
            player.holds.splice(holdIndex, 1);
            player.nextRollTriple = true;
            playSfx('playAugmentSelect');
            renderSidePanels(gamePlayers);
            openTileModal({
                title: '🎲🎲🎲 트리플 장전!',
                desc: '이번 턴 주사위를 3개 굴립니다!',
                actions: [{ label: '확인', variant: 'primary' }]
            });
            return;
        }

        case 'g_double': {
            player.holds.splice(holdIndex, 1);
            player.nextRollDouble = true;
            playSfx('playAugmentSelect');
            renderSidePanels(gamePlayers);
            openTileModal({
                title: '🎲 확정 더블 장전!',
                desc: '이번 턴 주사위가 확정으로 더블이 나옵니다!',
                actions: [{ label: '확인', variant: 'primary' }]
            });
            return;
        }

        case 'p_light_barrier': {
            player.holds.splice(holdIndex, 1);
            player.barrierCount += 2;
            playSfx('playAugmentSelect');
            renderSidePanels(gamePlayers);
            if (activeBoardScene) activeBoardScene.rebuildPawns();
            openTileModal({
                title: '✨ 빛의 결계 소환!',
                desc: '내가 받는 모든 불리한 효과를 2회 무효화하는 결계가 활성화되었습니다.',
                actions: [{ label: '확인', variant: 'primary' }]
            });
            return;
        }

        case 'p_steal_land': {
            const oppProps = activeBoardScene.tiles32.filter((t) => {
                if (t.type !== 'property' || !t.ownerId || t.ownerId === player.id) return false;
                const owner = getPlayerById(t.ownerId);
                return owner && !owner.bankrupted;
            });
            if (oppProps.length === 0) {
                openTileModal({
                    title: '안내',
                    desc: '상대방이 소유한 땅이 없습니다.',
                    actions: [{ label: '확인', variant: 'secondary' }]
                });
                return;
            }

            openTileModal({
                title: '🏴‍☠️ 니땅내땅 · 빼앗을 땅 선택',
                desc: '상대가 소유 중인 땅 1개를 선택해 내 소유로 가져옵니다.',
                doorTiles: oppProps.map((prop) => {
                    const owner = getPlayerById(prop.ownerId);
                    return {
                        ...prop,
                        label: `${prop.city} (${owner ? owner.name : '상대'})`,
                        onSelect: (chosenProp) => {
                            closeTileModal();
                            player.holds.splice(holdIndex, 1);
                            const ownerObj = getPlayerById(chosenProp.ownerId);
                            const blocked = ownerObj ? tryBlockNegativeEffect(ownerObj, player.name, '니땅내땅') : null;
                            if (blocked) {
                                renderSidePanels(gamePlayers);
                                openTileModal({
                                    title: '🛡️ 방어 성공!',
                                    desc: blocked,
                                    actions: [{ label: '확인', variant: 'primary' }]
                                });
                                return;
                            }
                            chosenProp.ownerId = player.id;
                            chosenProp.ownerColorPhaser = player.colorPhaser;
                            chosenProp.color = blendColorWithWhite(player.colorPhaser, 0.72);
                            chosenProp.border = player.colorPhaser;
                            playSfx('playBuyLand');
                            activeBoardScene.rebuildPropertyVisuals();
                            renderSidePanels(gamePlayers);
                            openTileModal({
                                title: '🎉 땅 강탈 성공!',
                                desc: `[${chosenProp.city}]의 소유권과 색상이 ${player.name}님에게 넘어왔습니다!`,
                                actions: [{ label: '확인', variant: 'primary' }]
                            });
                        }
                    };
                }),
                actions: [{ label: '취소', variant: 'secondary' }]
            });
            return;
        }

        case 'p_miracle': {
            if (miracleUsedPlayerIds.has(player.id)) {
                openTileModal({
                    title: '사용 불가',
                    desc: '구사일생은 게임 한 판당 한 번만 사용할 수 있습니다.',
                    actions: [{ label: '확인', variant: 'secondary' }]
                });
                return;
            }
            if (player.money > 0) {
                openTileModal({
                    title: '구사일생',
                    desc: '게임당 1회 발동 가능. 파산(보유 자금 0원) 상태일 때 자동 발동하여 부활 코인 1개와 함께 50만 원을 들고 출발 지점에서 부활하는 보험 카드입니다.',
                    actions: [{ label: '확인', variant: 'secondary' }]
                });
                return;
            }
            const bankRes = evaluateBankruptcyOrMiracle(player);
            openTileModal({
                title: '🔥 구사일생 부활!',
                desc: bankRes.note.trim() || `${player.name}님이 50만 원을 가지고 출발 지점에서 부활했습니다!`,
                actions: [{ label: '확인', variant: 'primary' }]
            });
            return;
        }

        default: {
            openTileModal({
                title: `🃏 ${aug.name}`,
                desc: `${aug.desc}\n(상대 땅 도착 시 자동으로 사용 선택창이 열립니다.)`,
                actions: [{ label: '확인', variant: 'secondary' }]
            });
        }
    }
}

function triggerJailRelayIfNeeded(escapedPlayer) {
    if (escapedPlayer.jailRelayLeft && escapedPlayer.jailRelayLeft > 0) {
        const relayCount = escapedPlayer.jailRelayLeft;
        escapedPlayer.jailRelayLeft = 0;

        const alive = getAlivePlayers();
        const idx = alive.findIndex((p) => p.id === escapedPlayer.id);
        const nextTarget = alive[(idx + 1) % alive.length];
        if (nextTarget && nextTarget.id !== escapedPlayer.id && relayCount > 0) {
            nextTarget.jailRelayLeft = relayCount - 1;
            sendPlayerToJail(nextTarget);
        }
    }
}

function completeTurnStep(player, { allowDouble = false, isDouble = false, statusMsg = '' } = {}) {
    if (checkWinnerIfSingleSurvivor()) return;

    if (allowDouble && isDouble && !player.bankrupted) {
        isBusy = false;
        renderSidePanels(gamePlayers);
        updateTurnBanner(statusMsg || `🎲 더블! ${player.order}순서(${player.name})님 한 번 더 굴리세요!`);
        triggerBotTurnIfNeeded();
        return;
    }

    player.consecutiveDoubles = 0;

    const finishPlayerTurn = (taxNote = '') => {
        if (checkWinnerIfSingleSurvivor()) return;

        const proceedAfterRoundCheck = () => {
            if (checkWinnerIfSingleSurvivor()) return;
            const alive = getAlivePlayers();
            const currentIdx = alive.findIndex((p) => p.id === player.id);
            const nextPlayer = alive.length > 0
                ? alive[(currentIdx + 1) % alive.length]
                : gamePlayers[0];

            currentTurnOrder = nextPlayer.order;
            isBusy = false;

            renderSidePanels(gamePlayers);
            updateTurnBanner();
            triggerBotTurnIfNeeded();
        };

        if (typeof recordPlayerTurnCompletedAndCheckRound === 'function') {
            recordPlayerTurnCompletedAndCheckRound(player, proceedAfterRoundCheck);
        } else {
            proceedAfterRoundCheck();
        }
    };

    if (typeof applyPropertyTaxOnTurnEnd === 'function') {
        applyPropertyTaxOnTurnEnd(player, finishPlayerTurn);
    } else {
        finishPlayerTurn('');
    }
}

function handleTileLanding(player, tile, moveMeta = {}) {
    if (player.bankrupted) {
        completeTurnStep(player, { allowDouble: false, isDouble: false });
        return;
    }

    player.holds = Array.isArray(player.holds) ? player.holds : [];
    player.passives = Array.isArray(player.passives) ? player.passives : [];

    const { salaryReceived = 0, carpetRobbed = 0, isDouble = false, allowDouble = true } = moveMeta;
    const extraLines = [];
    if (salaryReceived > 0) extraLines.push(`(출발 통과 월급 +${salaryReceived}만 원 획득)`);
    if (carpetRobbed > 0) extraLines.push(`(V.I.P 카펫 위에서 멈춰 -${carpetRobbed}만 원 강탈당함!)`);

    let carpetBankNote = '';
    if (carpetRobbed > 0) {
        const carpetBankRes = evaluateBankruptcyOrMiracle(player);
        if (carpetBankRes.note) {
            carpetBankNote = carpetBankRes.note;
            if (carpetBankRes.status === 'bankrupted') {
                openTileModal({
                    title: '💀 V.I.P 카펫 강탈로 파산!',
                    desc: `${player.name}님이 V.I.P 카펫 통행료 강탈 여파로 파산했습니다.${carpetBankNote}`,
                    actions: [{
                        label: '확인',
                        variant: 'primary',
                        onClick: () => completeTurnStep(player, { allowDouble: false, isDouble: false })
                    }]
                });
                return;
            }
        }
    }

    if (allowDouble && isDouble) extraLines.push(`🎲 더블 달성! 확인 후 주사위를 한 번 더 굴릴 수 있습니다.`);
    const extraText = (extraLines.length > 0 ? `\n${extraLines.join('\n')}` : '') + carpetBankNote;

    if (tile.type === 'corner') {
        if (tile.cornerKey === 'start') {
            openTileModal({
                title: '출발 칸 도착',
                desc: `${player.name}님이 출발 칸에 도착했습니다.${extraText}`,
                actions: [{
                    label: allowDouble && isDouble ? '한 번 더 굴리기' : '턴 넘기기',
                    variant: 'primary',
                    onClick: () => completeTurnStep(player, {
                        allowDouble,
                        isDouble,
                        statusMsg: allowDouble && isDouble ? '' : `${player.name} 출발 도착 · 다음 턴으로 이동`
                    })
                }]
            });
            return;
        }

        if (tile.cornerKey === 'jail') {
            player.jailTurns = 2;
            playSfx('playJailAlarm');
            renderSidePanels(gamePlayers);
            openTileModal({
                title: '🔒 감옥 수감!',
                desc: `${player.name}님이 감옥에 갇혔습니다.\n본인 턴에 주사위를 굴려 더블이 나오면 즉시 탈출하며, 2턴 내내 실패하면 2턴 휴식 후 풀려납니다.${extraText}`,
                actions: [{
                    label: '확인',
                    variant: 'primary',
                    onClick: () => completeTurnStep(player, {
                        allowDouble: false,
                        isDouble: false,
                        statusMsg: `${player.name} 감옥 수감!`
                    })
                }]
            });
            return;
        }

        if (tile.cornerKey === 'door') {
            player.pendingDoor = true;
            renderSidePanels(gamePlayers);
            openTileModal({
                title: '🚪 어디로든 문 도착!',
                desc: `${player.name}님이 어디로든 문에 도착했습니다.\n이번 턴은 종료되며, 다음 본인 턴에 원하는 칸을 선택해 이동할 수 있습니다.${extraText}`,
                actions: [{
                    label: '턴 종료',
                    variant: 'primary',
                    onClick: () => completeTurnStep(player, {
                        allowDouble: false,
                        isDouble: false,
                        statusMsg: `${player.name} 어디로든 문 대기 (다음 턴에 이동)`
                    })
                }]
            });
            return;
        }

        if (tile.cornerKey === 'roulette') {
            const finishRouletteTile = () => {
                completeTurnStep(player, {
                    allowDouble,
                    isDouble,
                    statusMsg: allowDouble && isDouble ? '' : `${player.name} 카오스 룰렛 발동`
                });
            };
            if (extraText) {
                openTileModal({
                    title: '🎰 카오스 룰렛 칸 도착',
                    desc: `${player.name}님이 카오스 룰렛 칸에 도착했습니다.${extraText}`,
                    actions: [{
                        label: '룰렛 돌리기',
                        variant: 'primary',
                        onClick: () => {
                            if (typeof triggerRouletteSpin === 'function') {
                                triggerRouletteSpin('roulette_tile', player, finishRouletteTile);
                            } else {
                                finishRouletteTile();
                            }
                        }
                    }]
                });
            } else if (typeof triggerRouletteSpin === 'function') {
                triggerRouletteSpin('roulette_tile', player, finishRouletteTile);
            } else {
                finishRouletteTile();
            }
            return;
        }
    }

    if (tile.type === 'augment') {
        openAugmentSelectionModal(player, tile.tier, () => {
            completeTurnStep(player, {
                allowDouble,
                isDouble,
                statusMsg: allowDouble && isDouble ? '' : `${player.name} ${AUGMENT_TIER_LABEL[tile.tier]} 증강 선택 완료`
            });
        });
        return;
    }

    if (tile.type === 'property') {
        if (!tile.ownerId) {
            const buyPrice = getPropertyPurchasePrice(tile);
            const canAfford = player.money >= buyPrice;
            const actions = [];

            if (canAfford) {
                actions.push({
                    label: `구매 (${buyPrice}만)`,
                    variant: 'primary',
                    onClick: () => {
                        player.money -= buyPrice;
                        tile.ownerId = player.id;
                        tile.ownerColorPhaser = player.colorPhaser;
                        tile.color = blendColorWithWhite(player.colorPhaser, 0.72);
                        tile.border = player.colorPhaser;
                        playSfx('playBuyLand');
                        activeBoardScene.rebuildPropertyVisuals();
                        renderSidePanels(gamePlayers);
                        completeTurnStep(player, {
                            allowDouble,
                            isDouble,
                            statusMsg: allowDouble && isDouble ? '' : `${player.name}님이 [${tile.city}] 구매 완료!`
                        });
                    }
                });
            }

            actions.push({
                label: canAfford ? '패스' : '자금 부족 (패스)',
                variant: 'secondary',
                onClick: () => completeTurnStep(player, {
                    allowDouble,
                    isDouble,
                    statusMsg: allowDouble && isDouble ? '' : `${player.name}님이 [${tile.city}] 구매 패스`
                })
            });

            const discountNote = buyPrice < tile.price ? ` (빈집털이 20% 할인 적용: 원가 ${tile.price}만 원)` : '';
            openTileModal({
                title: `🏙️ ${tile.city} (${tile.landmark})`,
                desc: `주인이 없는 땅입니다.\n구매 가격: ${buyPrice}만 원${discountNote} / 보유 자금: ${player.money}만 원${extraText}`,
                actions
            });
            return;
        }

        if (tile.ownerId === player.id) {
            let festivalMsg = '';
            if (hasPassive(player, 'g_festival')) {
                tile.festivalMult = (tile.festivalMult || 1) * 2;
                playSfx('playAugmentSelect');
                activeBoardScene.rebuildPropertyVisuals();
                festivalMsg = `\n🎉 [축제] 발동! [${tile.city}] 통행료가 x${tile.festivalMult}배로 상승했습니다!`;
            }
            openTileModal({
                title: `🏠 내 땅: ${tile.city}`,
                desc: `이미 ${player.name}님이 소유한 땅입니다.${festivalMsg}${extraText}`,
                actions: [{
                    label: allowDouble && isDouble ? '한 번 더 굴리기' : '확인',
                    variant: 'primary',
                    onClick: () => completeTurnStep(player, {
                        allowDouble,
                        isDouble,
                        statusMsg: allowDouble && isDouble ? '' : `${player.name}님 내 땅 [${tile.city}] 도착`
                    })
                }]
            });
            return;
        }

        const owner = getPlayerById(tile.ownerId);
        if (owner) owner.holds = Array.isArray(owner.holds) ? owner.holds : [];
        const baseToll = calculatePropertyToll(tile, owner);
        const ownerName = owner ? owner.name : '다른 플레이어';

        const finishTollSettlement = (finalToll, note = '', payer = player, shiftedToVictim = false) => {
            const actualPaid = Math.min(payer.money, finalToll);
            payer.money -= actualPaid;
            if (owner && !owner.bankrupted) owner.money += actualPaid;
            if (actualPaid > 0) playSfx('playTollPay');

            const bankRes = evaluateBankruptcyOrMiracle(payer);
            if (bankRes.note) {
                note += bankRes.note;
            }

            renderSidePanels(gamePlayers);

            const takeoverIdx = player.holds.findIndex((h) => h.id === 'g_takeover');
            const takeoverCost = Math.round(tile.price * 0.5);
            const postActions = [];

            if (!player.bankrupted && !shiftedToVictim && takeoverIdx >= 0 && player.money >= takeoverCost) {
                postActions.push({
                    label: `이게 왜 니 땅이야! 인수 (${takeoverCost}만)`,
                    variant: 'warning',
                    onClick: () => {
                        player.holds.splice(takeoverIdx, 1);
                        player.money -= takeoverCost;
                        if (owner && !owner.bankrupted) owner.money += takeoverCost;
                        tile.ownerId = player.id;
                        tile.ownerColorPhaser = player.colorPhaser;
                        tile.color = blendColorWithWhite(player.colorPhaser, 0.72);
                        tile.border = player.colorPhaser;
                        playSfx('playBuyLand');
                        activeBoardScene.rebuildPropertyVisuals();
                        renderSidePanels(gamePlayers);
                        completeTurnStep(player, {
                            allowDouble,
                            isDouble,
                            statusMsg: `${player.name}님이 [${tile.city}]를 ${takeoverCost}만 원에 인수했습니다!`
                        });
                    }
                });
            }

            postActions.push({
                label: (allowDouble && isDouble && !player.bankrupted) ? '한 번 더 굴리기' : '확인',
                variant: 'primary',
                onClick: () => completeTurnStep(player, {
                    allowDouble: allowDouble && !player.bankrupted,
                    isDouble,
                    statusMsg: (allowDouble && isDouble && !player.bankrupted) ? '' : `${payer.name} → ${ownerName} 통행료 ${actualPaid}만 지불`
                })
            });

            const payerDesc = shiftedToVictim
                ? `${payer.name}님이 대신 통행료 ${actualPaid}만 원을 지불했습니다. (${player.name}님 지불액 0원)`
                : `${ownerName}님 소유의 [${tile.city}]에 도착했습니다.\n지불 통행료: ${actualPaid}만 원`;

            openTileModal({
                title: bankRes.status === 'bankrupted' ? `💀 파산 탈락 (${tile.city})` : `💸 통행료 정산 (${tile.city})`,
                desc: `${payerDesc}${note}${extraText}`,
                actions: postActions
            });
        };

        const tollActions = [];
        const angelIdx = player.holds.findIndex((h) => h.id === 'g_angel');
        const halfIdx = player.holds.findIndex((h) => h.id === 's_toll_half');
        const shiftIdx = player.holds.findIndex((h) => h.id === 'p_toll_shift');

        if (angelIdx >= 0) {
            tollActions.push({
                label: '천사 카드 사용 (면제)',
                variant: 'primary',
                onClick: () => {
                    player.holds.splice(angelIdx, 1);
                    const devilIdx = owner ? owner.holds.findIndex((h) => h.id === 'g_devil') : -1;
                    if (devilIdx >= 0) {
                        owner.holds.splice(devilIdx, 1);
                        finishTollSettlement(baseToll, `\n😈 ${ownerName}님의 [악마 카드]로 천사 카드가 무효화되었습니다!`, player, false);
                    } else {
                        finishTollSettlement(0, `\n😇 [천사 카드]로 통행료가 면제되었습니다!`, player, false);
                    }
                }
            });
        }

        if (halfIdx >= 0) {
            tollActions.push({
                label: `통행료 할인 (${Math.round(baseToll * 0.5)}만)`,
                variant: 'warning',
                onClick: () => {
                    player.holds.splice(halfIdx, 1);
                    finishTollSettlement(Math.round(baseToll * 0.5), `\n🎟️ [통행료 할인] 적용!`, player, false);
                }
            });
        }

        if (shiftIdx >= 0) {
            const others = getAlivePlayers().filter((p) => p.id !== player.id);
            others.forEach((victim) => {
                tollActions.push({
                    label: `전가권 → ${victim.name}`,
                    variant: 'danger',
                    onClick: () => {
                        player.holds.splice(shiftIdx, 1);
                        const blocked = tryBlockNegativeEffect(victim, player.name, '통행료 전가권');
                        if (blocked) {
                            finishTollSettlement(baseToll, `\n${blocked}`, player, false);
                        } else {
                            finishTollSettlement(baseToll, `\n👉 [통행료 전가권] 발동! ${player.name} 대신 ${victim.name}님이 지불합니다.`, victim, true);
                        }
                    }
                });
            });
        }

        if (tollActions.length > 0) {
            tollActions.push({
                label: `그냥 지불 (${baseToll}만)`,
                variant: 'secondary',
                onClick: () => finishTollSettlement(baseToll, '', player, false)
            });

            openTileModal({
                title: `💸 ${ownerName}의 땅 [${tile.city}] 도착`,
                desc: `통행료 ${baseToll}만 원이 발생했습니다.\n보유 중인 방어/할인 카드를 사용하시겠습니까?`,
                actions: tollActions
            });
        } else {
            finishTollSettlement(baseToll, '', player, false);
        }
        return;
    }

    completeTurnStep(player, {
        allowDouble,
        isDouble,
        statusMsg: allowDouble && isDouble ? '' : `${player.name} → [${tile.label || '일반 칸'}] 도착`
    });
}

function openPendingDoorSelector(player) {
    isBusy = true;
    updateTurnBanner(`${player.order}순서(${player.name}) 어디로든 문 목적지 선택 중...`);

    const selectableTiles = activeBoardScene.tiles32.filter((t) => t.cornerKey !== 'door');

    openTileModal({
        title: '🚪 어디로든 문 발동!',
        desc: `${player.name}님, 이동할 목적지 칸을 선택하세요.\n(어디로든 문 칸을 제외한 모든 칸으로 이동 가능)`,
        doorTiles: selectableTiles.map((t) => ({
            ...t,
            onSelect: (chosenTile) => {
                closeTileModal();
                player.pendingDoor = false;
                renderSidePanels(gamePlayers);

                activeBoardScene.teleportPlayerToTile(player, chosenTile.index, { grantLapSalary: true }, (teleMeta) => {
                    handleTileLanding(player, chosenTile, {
                        salaryReceived: teleMeta.salaryReceived,
                        isDouble: false,
                        allowDouble: false
                    });
                });
            }
        }))
    });
}

const rollDiceBtn = document.getElementById('btn-roll-dice');
const die1El = document.getElementById('die-1');
const die2El = document.getElementById('die-2');
const die3El = document.getElementById('die-3');
const diceSumLabel = document.getElementById('dice-sum-label');

function runDiceAnimationWithValues({ d1, d2, d3 = 0, useTriple = false, isDouble = false, isTripleHit = false, totalSteps = 0 }) {
    if (!activeBoardScene) return;
    const activePlayer = getCurrentTurnPlayer();
    if (!activePlayer || activePlayer.bankrupted) {
        checkWinnerIfSingleSurvivor();
        return;
    }

    isBusy = true;
    updateTurnBanner();

    die3El.style.display = useTriple ? 'flex' : 'none';
    [die1El, die2El, die3El].forEach((el) => {
        el.classList.remove('double-hit');
        el.classList.add('rolling');
    });
    diceSumLabel.innerText = '굴리는 중...';

    let tick = 0;
    const totalTicks = 8;
    const rollTimer = setInterval(() => {
        tick += 1;
        playSfx('playDiceTick');
        die1El.innerText = String(Math.floor(Math.random() * 6) + 1);
        die2El.innerText = String(Math.floor(Math.random() * 6) + 1);
        if (useTriple) die3El.innerText = String(Math.floor(Math.random() * 6) + 1);

        if (tick >= totalTicks) {
            clearInterval(rollTimer);

            playSfx('playDiceResult', isDouble, isTripleHit);

            die1El.innerText = String(d1);
            die2El.innerText = String(d2);
            if (useTriple) die3El.innerText = String(d3);

            [die1El, die2El, die3El].forEach((el) => el.classList.remove('rolling'));
            if (isDouble) {
                die1El.classList.add('double-hit');
                die2El.classList.add('double-hit');
                if (isTripleHit) die3El.classList.add('double-hit');
            }

            const passiveBonusNotes = [];
            if (hasPassive(activePlayer, 's_lucky7') && totalSteps === 7) {
                activePlayer.money += 30;
                playSfx('playCoinGain');
                passiveBonusNotes.push('🍀 럭키 세븐 +30만 원!');
            }
            if (hasPassive(activePlayer, 'g_gold_dice')) {
                if (isTripleHit) {
                    activePlayer.money += 333;
                    playSfx('playCoinGain');
                    passiveBonusNotes.push('👑 황금 주사위 트리플 +333만 원!');
                } else if (isDouble) {
                    activePlayer.money += 22;
                    playSfx('playCoinGain');
                    passiveBonusNotes.push('✨ 황금 주사위 더블 +22만 원!');
                }
            }
            if (passiveBonusNotes.length > 0) {
                renderSidePanels(gamePlayers);
            }

            const diceText = useTriple ? `${d1} + ${d2} + ${d3} = ${totalSteps}칸` : `${d1} + ${d2} = ${totalSteps}칸`;
            diceSumLabel.innerText = isTripleHit ? `${diceText} (트리플!)` : isDouble ? `${diceText} (더블!)` : diceText;

            const finishNormalMoveOrEffects = () => {
                if (activePlayer.bankrupted) {
                    completeTurnStep(activePlayer, { allowDouble: false, isDouble: false });
                    return;
                }

                if (isDouble) {
                    activePlayer.consecutiveDoubles = (activePlayer.consecutiveDoubles || 0) + 1;
                    const infiniteDouble = typeof isRouletteInfiniteDouble === 'function' && isRouletteInfiniteDouble();
                    if (!infiniteDouble && activePlayer.consecutiveDoubles >= 3) {
                        activePlayer.consecutiveDoubles = 0;
                        sendPlayerToJail(activePlayer);
                        renderSidePanels(gamePlayers);
                        openTileModal({
                            title: '🔒 연속 더블 3회 감옥 수감!',
                            desc: `${activePlayer.name}님이 더블을 연속 3회 기록하여 감옥에 수감되었습니다.`,
                            actions: [{
                                label: '확인',
                                variant: 'primary',
                                onClick: () => completeTurnStep(activePlayer, { allowDouble: false, isDouble: false })
                            }]
                        });
                        return;
                    }
                } else {
                    activePlayer.consecutiveDoubles = 0;
                }

                updateTurnBanner(
                    isDouble
                        ? `🎲 더블! ${activePlayer.order}순서(${activePlayer.name}) · ${totalSteps}칸 이동! ${passiveBonusNotes.join(' ')}`
                        : `${activePlayer.order}순서(${activePlayer.name}) · ${totalSteps}칸 이동! ${passiveBonusNotes.join(' ')}`
                );

                activeBoardScene.movePlayerClockwise(activePlayer, totalSteps, (moveMeta) => {
                    const landedTile = activeBoardScene.tiles32[activePlayer.tileIndex];
                    handleTileLanding(activePlayer, landedTile, {
                        ...moveMeta,
                        isDouble,
                        allowDouble: true
                    });
                });
            };

            if (activePlayer.jailTurns > 0) {
                if (isDouble) {
                    activePlayer.jailTurns = 0;
                    activePlayer.consecutiveDoubles = 0;
                    triggerJailRelayIfNeeded(activePlayer);
                    renderSidePanels(gamePlayers);
                    updateTurnBanner(`🎉 더블! ${activePlayer.name} 감옥 탈출! ${totalSteps}칸 이동!`);

                    activeBoardScene.movePlayerClockwise(activePlayer, totalSteps, (moveMeta) => {
                        const landedTile = activeBoardScene.tiles32[activePlayer.tileIndex];
                        handleTileLanding(activePlayer, landedTile, {
                            ...moveMeta,
                            isDouble: false,
                            allowDouble: false
                        });
                    });
                } else {
                    activePlayer.jailTurns -= 1;
                    if (activePlayer.jailTurns === 0) {
                        triggerJailRelayIfNeeded(activePlayer);
                    }
                    renderSidePanels(gamePlayers);

                    const releasedAfterWait = activePlayer.jailTurns === 0;
                    const jailMsg = releasedAfterWait
                        ? `${activePlayer.name}님이 더블에 실패해 2턴 강제 휴식을 모두 마쳤습니다.\n다음 턴부터 정상 이동할 수 있습니다.`
                        : `${activePlayer.name}님이 더블에 실패해 감옥에 남습니다.\n(남은 휴식 및 탈출 기회: ${activePlayer.jailTurns}턴)`;

                    openTileModal({
                        title: '🔒 감옥 탈출 실패',
                        desc: jailMsg,
                        actions: [{
                            label: '다음 턴으로',
                            variant: 'primary',
                            onClick: () => completeTurnStep(activePlayer, {
                                allowDouble: false,
                                isDouble: false,
                                statusMsg: `${activePlayer.name} 감옥 잔류`
                            })
                        }]
                    });
                }
                return;
            }

            if (typeof isRouletteFourPenaltyActive === 'function' && isRouletteFourPenaltyActive() && totalSteps === 4) {
                handleFourDiceSumPenalty(activePlayer, finishNormalMoveOrEffects);
                return;
            }

            finishNormalMoveOrEffects();
        }
    }, 65);
}

function rollDiceForActivePlayer() {
    if (isBusy || isGameOver || !activeBoardScene) return;

    const activePlayer = getCurrentTurnPlayer();
    if (!activePlayer || activePlayer.bankrupted) {
        checkWinnerIfSingleSurvivor();
        return;
    }

    if (activePlayer.pendingDoor) {
        playSfx('playClick');
        openPendingDoorSelector(activePlayer);
        return;
    }

    const useTriple = !!activePlayer.nextRollTriple || (typeof isRouletteTripleDice === 'function' && isRouletteTripleDice());
    const forceDouble = !!activePlayer.nextRollDouble;
    activePlayer.nextRollTriple = false;
    activePlayer.nextRollDouble = false;

    const d1 = Math.floor(Math.random() * 6) + 1;
    const d2 = forceDouble ? d1 : (Math.floor(Math.random() * 6) + 1);
    const d3 = useTriple ? (Math.floor(Math.random() * 6) + 1) : 0;

    const totalSteps = d1 + d2 + d3;
    const isTripleHit = useTriple && (d1 === d2 && d2 === d3);
    const isDouble = !useTriple ? (d1 === d2) : (d1 === d2 || d2 === d3 || d1 === d3);

    runDiceAnimationWithValues({
        d1, d2, d3, useTriple, isDouble, isTripleHit, totalSteps
    });
}

if (rollDiceBtn) {
    rollDiceBtn.addEventListener('click', () => {
        if (!isMyTurnNow()) return;
        rollDiceForActivePlayer();
    });
}

function computeSafeBoardSize() {
    const stageEl = document.getElementById('board-center-stage');
    const rect = stageEl ? stageEl.getBoundingClientRect() : null;
    const stageW = rect && rect.width > 0 ? rect.width : (window.innerWidth - 300 - 340 - 44);
    const stageH = rect && rect.height > 0 ? rect.height : (window.innerHeight - 52 - 20);
    const borderAllowance = 14;
    return Math.max(420, Math.floor(Math.min(stageW, stageH) - borderAllowance));
}

const canvasSize = computeSafeBoardSize();

const phaserGame = new Phaser.Game({
    type: Phaser.AUTO,
    width: canvasSize,
    height: canvasSize,
    parent: 'phaser-game-container',
    backgroundColor: '#f2ffc2',
    scene: [ChaosBoardScene]
});

window.addEventListener('resize', () => {
    const nextSize = computeSafeBoardSize();
    if (phaserGame && phaserGame.scale && Math.abs(phaserGame.scale.width - nextSize) >= 4) {
        phaserGame.scale.resize(nextSize, nextSize);
    }
});

// ⚙️ 설정 팝업 및 사운드 슬라이더 제어
(function initSettingsPopup() {
    const openBtn = document.getElementById('btn-open-settings');
    const closeBtn = document.getElementById('btn-close-settings');
    const modal = document.getElementById('settings-modal');
    const sliderMaster = document.getElementById('slider-master');
    const sliderBgm = document.getElementById('slider-bgm');
    const sliderSfx = document.getElementById('slider-sfx');
    const valMaster = document.getElementById('val-master');
    const valBgm = document.getElementById('val-bgm');
    const valSfx = document.getElementById('val-sfx');
    const muteBtn = document.getElementById('btn-toggle-mute');
    const testSfxBtn = document.getElementById('btn-test-sfx');

    if (!openBtn || !modal) return;

    function getAudioState() {
        if (typeof soundFX !== 'undefined' && soundFX && soundFX.settings) {
            return soundFX.settings;
        }
        return { master: 0.7, bgm: 0.45, sfx: 0.8, muted: false };
    }

    function syncUI() {
        const st = getAudioState();
        const m = Math.round((st.master ?? 0.7) * 100);
        const b = Math.round((st.bgm ?? 0.45) * 100);
        const s = Math.round((st.sfx ?? 0.8) * 100);

        if (sliderMaster) sliderMaster.value = m;
        if (sliderBgm) sliderBgm.value = b;
        if (sliderSfx) sliderSfx.value = s;

        if (valMaster) valMaster.innerText = `${m}%`;
        if (valBgm) valBgm.innerText = `${b}%`;
        if (valSfx) valSfx.innerText = `${s}%`;

        if (muteBtn) {
            muteBtn.innerText = st.muted ? '🔊 음소거 해제' : '🔇 전체 음소거';
        }
    }

    syncUI();

    openBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        playSfx('playClick');
        syncUI();
        modal.classList.add('open');
    });

    if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            playSfx('playClick');
            modal.classList.remove('open');
        });
    }

    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            modal.classList.remove('open');
        }
    });

    if (sliderMaster) {
        sliderMaster.addEventListener('input', (e) => {
            const v = Number(e.target.value);
            if (valMaster) valMaster.innerText = `${v}%`;
            playSfx('setVolume', 'master', v);
        });
    }

    if (sliderBgm) {
        sliderBgm.addEventListener('input', (e) => {
            const v = Number(e.target.value);
            if (valBgm) valBgm.innerText = `${v}%`;
            playSfx('setVolume', 'bgm', v);
        });
    }

    if (sliderSfx) {
        sliderSfx.addEventListener('input', (e) => {
            const v = Number(e.target.value);
            if (valSfx) valSfx.innerText = `${v}%`;
            playSfx('setVolume', 'sfx', v);
        });
    }

    if (muteBtn) {
        muteBtn.addEventListener('click', () => {
            playSfx('toggleMute');
            syncUI();
            playSfx('playClick');
        });
    }

    if (testSfxBtn) {
        testSfxBtn.addEventListener('click', () => {
            playSfx('playDiceResult', true, false);
        });
    }
})();