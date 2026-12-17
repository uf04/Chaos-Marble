const ROULETTE_POOLS = {
    normal: {
        passives: [
            {
                id: 'r_n_inflation',
                kind: 'passive',
                name: '물가폭등',
                desc: '모든 땅의 통행료가 1.5배 상승합니다.'
            },
            {
                id: 'r_n_line_fav',
                kind: 'passive',
                name: '라인편애',
                desc: '상·하·좌·우 중 한 라인의 통행료가 1.5배 상승합니다.'
            },
            {
                id: 'r_n_house_sale',
                kind: 'passive',
                name: '빈집털이',
                desc: '주인 없는 땅의 구매 비용이 20% 할인됩니다.'
            },
            {
                id: 'r_n_reverse',
                kind: 'passive',
                name: '역주행',
                desc: '말이 이동하는 방향이 반대가 됩니다. (출발 칸 통과 시 월급 지급)'
            },
            {
                id: 'r_n_inf_double',
                kind: 'passive',
                name: '무한 더블',
                desc: '주사위 더블 연속 3회가 떠도 감옥에 가지 않습니다.'
            },
            {
                id: 'r_n_dice_god',
                kind: 'passive',
                name: '주사위의 신',
                desc: '주사위를 3개 굴립니다.'
            }
        ],
        instants: [
            {
                id: 'r_n_comeback',
                kind: 'instant',
                name: '역전지원금',
                desc: '보유자금이 가장 많은 플레이어에게서 10%를 징수하고 꼴찌에게 줍니다.'
            },
            {
                id: 'r_n_landlord',
                kind: 'instant',
                name: '건물주 보너스',
                desc: '땅을 1개 이상 가진 플레이어들이 보유 땅 수 × 25만 원을 받습니다.'
            }
        ]
    },
    chaos: {
        passives: [
            {
                id: 'r_c_inflation',
                kind: 'passive',
                name: '물가폭등(카오스)',
                desc: '모든 땅의 통행료가 3배 상승합니다.'
            },
            {
                id: 'r_c_line_fav',
                kind: 'passive',
                name: '라인편애(카오스)',
                desc: '상·하·좌·우 중 한 라인의 통행료가 3배 상승합니다.'
            },
            {
                id: 'r_c_dice_god',
                kind: 'passive',
                name: '주사위의 신',
                desc: '주사위를 3개 굴립니다.'
            },
            {
                id: 'r_c_reverse',
                kind: 'passive',
                name: '역주행',
                desc: '말이 이동하는 방향이 반대가 됩니다. (출발 칸 통과 시 월급 지급)'
            },
            {
                id: 'r_c_prop_tax',
                kind: 'passive',
                name: '재산세 고지서',
                desc: '땅을 소유한 플레이어가 턴을 마칠 때마다 보유 땅 1개당 20만 원을 납부합니다.'
            },
            {
                id: 'r_c_four',
                kind: 'passive',
                name: '4',
                desc: '주사위 합 4가 나오면 -444만 원 정산됩니다.'
            }
        ],
        instants: [
            {
                id: 'r_c_meteor',
                kind: 'instant',
                name: '메테오',
                desc: '랜덤으로 5개의 땅을 강제 매각합니다.'
            },
            {
                id: 'r_c_prism_all',
                kind: 'instant',
                name: '프리즘!',
                desc: '모든 플레이어가 프리즘 증강을 하나씩 선택합니다.'
            }
        ]
    }
};

const LINE_KEYS = ['top', 'bottom', 'left', 'right'];
const LINE_LABELS = {
    top: '상단 라인',
    bottom: '하단 라인',
    left: '좌측 라인',
    right: '우측 라인'
};

let currentRoundTurn = 1;
let completedPlayersInRound = new Set();
let activeRoulettePassive = null;
let favoredLineKey = null;
let rouletteStartedOnGameStart = false;
let chaosTriggeredAtTurn21 = false;

function getRoulettePhase(turn = currentRoundTurn) {
    return turn >= 21 ? 'chaos' : 'normal';
}

function getRoulettePhaseLabel(turn = currentRoundTurn) {
    return getRoulettePhase(turn) === 'chaos' ? '카오스 상태' : '노말 상태';
}

function pickRandomLineKey() {
    return LINE_KEYS[Math.floor(Math.random() * LINE_KEYS.length)];
}

function ensureRouletteStylesAndOverlay() {
    if (!document.getElementById('chaos-roulette-dynamic-style')) {
        const style = document.createElement('style');
        style.id = 'chaos-roulette-dynamic-style';
        style.textContent = `
            #chaos-screen-overlay {
                position: fixed;
                inset: 0;
                pointer-events: none;
                z-index: 850;
                opacity: 0;
                transition: opacity 0.6s ease;
                background:
                    radial-gradient(circle at center, rgba(220, 20, 60, 0) 48%, rgba(185, 28, 28, 0.26) 82%, rgba(127, 29, 29, 0.52) 100%);
                box-shadow: inset 0 0 90px rgba(239, 68, 68, 0.45);
            }
            #chaos-screen-overlay.active {
                opacity: 1;
                animation: chaosVignettePulse 2.6s ease-in-out infinite;
            }
            #chaos-screen-overlay.flash-burst {
                opacity: 1 !important;
                background:
                    radial-gradient(circle at center, rgba(239, 68, 68, 0.14) 25%, rgba(220, 38, 38, 0.48) 78%, rgba(127, 29, 29, 0.78) 100%);
                box-shadow: inset 0 0 140px rgba(248, 113, 113, 0.85);
            }
            @keyframes chaosVignettePulse {
                0%, 100% {
                    box-shadow: inset 0 0 75px rgba(220, 38, 38, 0.35);
                    filter: saturate(1);
                }
                50% {
                    box-shadow: inset 0 0 120px rgba(239, 68, 68, 0.62);
                    filter: saturate(1.22);
                }
            }
            #roulette-bar-modal {
                position: fixed;
                inset: 0;
                z-index: 1200;
                display: none;
                align-items: center;
                justify-content: center;
                background: rgba(15, 23, 42, 0.62);
                backdrop-filter: blur(2px);
            }
            #roulette-bar-modal.open {
                display: flex;
            }
            .roulette-bar-panel {
                width: min(680px, 92vw);
                background: linear-gradient(180deg, #1e293b 0%, #0f172a 100%);
                border: 3px solid #f59e0b;
                border-radius: 18px;
                padding: 18px 20px 22px;
                box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
                color: #f8fafc;
            }
            .roulette-bar-panel.chaos-mode {
                border-color: #ef4444;
                box-shadow: 0 0 36px rgba(239, 68, 68, 0.55), 0 20px 50px rgba(0, 0, 0, 0.65);
            }
            .roulette-bar-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                margin-bottom: 12px;
                gap: 8px;
            }
            .roulette-bar-title {
                font-family: 'Jua', sans-serif;
                font-size: 20px;
                color: #fde047;
            }
            .roulette-bar-panel.chaos-mode .roulette-bar-title {
                color: #fca5a5;
            }
            .roulette-bar-sub {
                font-size: 12px;
                color: #cbd5e1;
                background: rgba(255, 255, 255, 0.08);
                padding: 4px 10px;
                border-radius: 999px;
            }
            .roulette-bar-track-wrap {
                position: relative;
                height: 82px;
                border-radius: 12px;
                overflow: hidden;
                background: #090d16;
                border: 2px solid rgba(255, 255, 255, 0.16);
            }
            .roulette-bar-pointer-top,
            .roulette-bar-pointer-bottom {
                position: absolute;
                left: 50%;
                transform: translateX(-50%);
                z-index: 6;
                width: 0;
                height: 0;
                pointer-events: none;
            }
            .roulette-bar-pointer-top {
                top: 0;
                border-left: 10px solid transparent;
                border-right: 10px solid transparent;
                border-top: 12px solid #facc15;
            }
            .roulette-bar-pointer-bottom {
                bottom: 0;
                border-left: 10px solid transparent;
                border-right: 10px solid transparent;
                border-bottom: 12px solid #facc15;
            }
            .roulette-bar-center-frame {
                position: absolute;
                top: 2px;
                bottom: 2px;
                left: calc(50% - 82px);
                width: 164px;
                border: 2.5px solid #facc15;
                border-radius: 10px;
                background: rgba(250, 204, 21, 0.08);
                z-index: 5;
                pointer-events: none;
            }
            .roulette-bar-panel.chaos-mode .roulette-bar-center-frame,
            .roulette-bar-panel.chaos-mode .roulette-bar-pointer-top,
            .roulette-bar-panel.chaos-mode .roulette-bar-pointer-bottom {
                border-color: #f87171;
                border-top-color: #f87171;
                border-bottom-color: #f87171;
                background: rgba(239, 68, 68, 0.12);
            }
            .roulette-bar-strip {
                display: flex;
                align-items: center;
                height: 100%;
                will-change: transform;
            }
            .roulette-bar-cell {
                flex: 0 0 156px;
                height: 64px;
                margin: 0 4px;
                border-radius: 10px;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                padding: 4px 8px;
                text-align: center;
                background: #1e293b;
                border: 1.5px solid rgba(148, 163, 184, 0.35);
                transition: transform 0.12s ease, box-shadow 0.12s ease, border-color 0.12s ease;
            }
            .roulette-bar-cell.instant {
                background: #31102f;
                border-color: rgba(244, 114, 182, 0.55);
            }
            .roulette-bar-cell.active-highlight {
                border-color: #fde047;
                box-shadow: 0 0 16px rgba(250, 204, 21, 0.65);
                transform: scale(1.04);
            }
            .roulette-bar-cell-kind {
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 0.03em;
                color: #93c5fd;
                margin-bottom: 2px;
            }
            .roulette-bar-cell.instant .roulette-bar-cell-kind {
                color: #f9a8d4;
            }
            .roulette-bar-cell-name {
                font-family: 'Jua', sans-serif;
                font-size: 15px;
                color: #ffffff;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                max-width: 100%;
            }
            .roulette-bar-footer {
                margin-top: 12px;
                min-height: 22px;
                text-align: center;
                font-family: 'Jua', sans-serif;
                font-size: 15px;
                color: #fde68a;
            }
            .roulette-hud-strip {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 6px;
                padding: 6px 8px;
                margin-bottom: 6px;
                border-radius: 8px;
                background: #f1f5f9;
                border: 1px solid #cbd5e1;
                font-size: 11px;
            }
            .roulette-hud-strip.chaos {
                background: #fef2f2;
                border-color: #fca5a5;
                color: #7f1d1d;
            }
            .roulette-turn-badge {
                font-weight: 700;
                background: #0f172a;
                color: #ffffff;
                padding: 2px 6px;
                border-radius: 5px;
            }
            .roulette-phase-badge.normal {
                background: #dcfce7;
                color: #166534;
                font-weight: 700;
                padding: 2px 6px;
                border-radius: 5px;
            }
            .roulette-phase-badge.chaos {
                background: #fee2e2;
                color: #b91c1c;
                font-weight: 700;
                padding: 2px 6px;
                border-radius: 5px;
            }
        `;
        document.head.appendChild(style);
    }

    if (!document.getElementById('chaos-screen-overlay')) {
        const overlay = document.createElement('div');
        overlay.id = 'chaos-screen-overlay';
        overlay.setAttribute('aria-hidden', 'true');
        document.body.appendChild(overlay);
    }

    if (!document.getElementById('roulette-bar-modal')) {
        const barModal = document.createElement('div');
        barModal.id = 'roulette-bar-modal';
        barModal.innerHTML = `
            <div class="roulette-bar-panel" id="roulette-bar-panel">
                <div class="roulette-bar-header">
                    <div class="roulette-bar-title" id="roulette-bar-title">🎰 카오스 룰렛</div>
                    <div class="roulette-bar-sub" id="roulette-bar-sub">노말 상태</div>
                </div>
                <div class="roulette-bar-track-wrap" id="roulette-bar-track-wrap">
                    <div class="roulette-bar-pointer-top"></div>
                    <div class="roulette-bar-center-frame"></div>
                    <div class="roulette-bar-pointer-bottom"></div>
                    <div class="roulette-bar-strip" id="roulette-bar-strip"></div>
                </div>
                <div class="roulette-bar-footer" id="roulette-bar-footer">룰렛이 돌아갑니다...</div>
            </div>
        `;
        document.body.appendChild(barModal);
    }
}

function triggerChaosFlashEffect() {
    ensureRouletteStylesAndOverlay();
    const overlay = document.getElementById('chaos-screen-overlay');
    if (!overlay) return;
    overlay.classList.add('active');
    overlay.classList.add('flash-burst');
    setTimeout(() => {
        overlay.classList.remove('flash-burst');
    }, 950);
}

function syncChaosScreenEffect() {
    ensureRouletteStylesAndOverlay();
    const overlay = document.getElementById('chaos-screen-overlay');
    if (!overlay) return;
    if (getRoulettePhase() === 'chaos') {
        overlay.classList.add('active');
    } else {
        overlay.classList.remove('active');
        overlay.classList.remove('flash-burst');
    }
}

function getRouletteFavoredLineMultiplier(tile) {
    if (!activeRoulettePassive || !favoredLineKey || !tile) return 1;
    if (typeof getTileLineKey !== 'function') return 1;
    if (getTileLineKey(tile) !== favoredLineKey) return 1;

    if (activeRoulettePassive.id === 'r_n_line_fav') return 1.5;
    if (activeRoulettePassive.id === 'r_c_line_fav') return 3;
    return 1;
}

function getRouletteTollMultiplier(tile) {
    let mult = 1;
    if (activeRoulettePassive) {
        if (activeRoulettePassive.id === 'r_n_inflation') mult *= 1.5;
        if (activeRoulettePassive.id === 'r_c_inflation') mult *= 3;
    }
    mult *= getRouletteFavoredLineMultiplier(tile);
    return mult;
}

function getRoulettePropertyDiscountRate() {
    if (activeRoulettePassive && activeRoulettePassive.id === 'r_n_house_sale') {
        return 0.2;
    }
    return 0;
}

function isRouletteReverseMove() {
    return !!(activeRoulettePassive && (activeRoulettePassive.id === 'r_n_reverse' || activeRoulettePassive.id === 'r_c_reverse'));
}

function isRouletteTripleDice() {
    return !!(activeRoulettePassive && (activeRoulettePassive.id === 'r_n_dice_god' || activeRoulettePassive.id === 'r_c_dice_god'));
}

function isRouletteInfiniteDouble() {
    return !!(activeRoulettePassive && activeRoulettePassive.id === 'r_n_inf_double');
}

function isRouletteFourPenaltyActive() {
    return !!(activeRoulettePassive && activeRoulettePassive.id === 'r_c_four');
}

function isRoulettePropertyTaxActive() {
    return !!(activeRoulettePassive && activeRoulettePassive.id === 'r_c_prop_tax');
}

function resetRouletteState() {
    currentRoundTurn = 1;
    completedPlayersInRound = new Set();
    activeRoulettePassive = null;
    favoredLineKey = null;
    rouletteStartedOnGameStart = false;
    chaosTriggeredAtTurn21 = false;
    syncChaosScreenEffect();
}

function getRouletteCandidates(source) {
    const phase = getRoulettePhase();
    const poolGroup = ROULETTE_POOLS[phase];
    const passiveOnly = source === 'game_start' || source === 'turn_21';
    const rawList = passiveOnly
        ? [...poolGroup.passives]
        : [...poolGroup.passives, ...poolGroup.instants];
    return rawList.map((item) => ({ ...item, phase }));
}

function drawRouletteEffect(source) {
    const candidates = getRouletteCandidates(source);
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    return { ...picked };
}

function playRouletteBarReel(source, pickedEffect, onReelComplete) {
    ensureRouletteStylesAndOverlay();
    const phase = getRoulettePhase();
    const phaseLabel = getRoulettePhaseLabel();
    const candidates = getRouletteCandidates(source);

    const modal = document.getElementById('roulette-bar-modal');
    const panel = document.getElementById('roulette-bar-panel');
    const titleEl = document.getElementById('roulette-bar-title');
    const subEl = document.getElementById('roulette-bar-sub');
    const stripEl = document.getElementById('roulette-bar-strip');
    const wrapEl = document.getElementById('roulette-bar-track-wrap');
    const footerEl = document.getElementById('roulette-bar-footer');

    if (!modal || !stripEl || !wrapEl) {
        onReelComplete();
        return;
    }

    const sourceLabelMap = {
        game_start: '게임 시작 패시브 추첨',
        turn_21: '21턴 카오스 진입 추첨!',
        roulette_tile: '카오스 룰렛 칸 추첨',
        roulette_ticket: '룰렛 티켓 추첨'
    };

    panel.classList.toggle('chaos-mode', phase === 'chaos');
    titleEl.innerText = `🎰 ${sourceLabelMap[source] || '룰렛 추첨'}`;
    subEl.innerText = `${currentRoundTurn}턴 · ${phaseLabel}`;
    footerEl.innerText = '막대 룰렛이 회전 중입니다...';

    const cellPitch = 164;
    const totalCells = 34;
    const targetCellIndex = 27;

    const cellsData = [];
    for (let i = 0; i < totalCells; i++) {
        if (i === targetCellIndex) {
            cellsData.push(pickedEffect);
        } else {
            const randItem = candidates[Math.floor(Math.random() * candidates.length)];
            cellsData.push(randItem);
        }
    }

    stripEl.style.transition = 'none';
    stripEl.style.transform = 'translateX(0px)';
    stripEl.innerHTML = cellsData.map((item, idx) => `
        <div class="roulette-bar-cell ${item.kind === 'instant' ? 'instant' : ''}" data-cell-idx="${idx}">
            <div class="roulette-bar-cell-kind">${item.kind === 'instant' ? '⚡ 즉시발동' : '🛡️ 패시브'}</div>
            <div class="roulette-bar-cell-name">${item.name}</div>
        </div>
    `).join('');

    modal.classList.add('open');

    const wrapWidth = wrapEl.clientWidth || 620;
    const targetCellCenter = targetCellIndex * cellPitch + cellPitch / 2;
    const finalOffset = Math.round(wrapWidth / 2 - targetCellCenter);

    let tickCount = 0;
    const highlightTimer = setInterval(() => {
        tickCount += 1;
        if (typeof playSfx === 'function') playSfx('playDiceTick');
        const allCells = stripEl.querySelectorAll('.roulette-bar-cell');
        allCells.forEach((el) => el.classList.remove('active-highlight'));
        const approxIdx = Math.min(totalCells - 1, Math.floor(tickCount * 1.15));
        if (allCells[approxIdx]) {
            allCells[approxIdx].classList.add('active-highlight');
        }
        if (tickCount >= 22) {
            clearInterval(highlightTimer);
        }
    }, 85);

    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            stripEl.style.transition = 'transform 2150ms cubic-bezier(0.12, 0.82, 0.22, 1)';
            stripEl.style.transform = `translateX(${finalOffset}px)`;
        });
    });

    setTimeout(() => {
        clearInterval(highlightTimer);
        const allCells = stripEl.querySelectorAll('.roulette-bar-cell');
        allCells.forEach((el) => el.classList.remove('active-highlight'));
        if (allCells[targetCellIndex]) {
            allCells[targetCellIndex].classList.add('active-highlight');
        }
        if (typeof playSfx === 'function') playSfx('playAugmentSelect');
        footerEl.innerText = `당첨: [${pickedEffect.kind === 'instant' ? '즉시발동' : '패시브'}] ${pickedEffect.name}`;
    }, 2200);

    setTimeout(() => {
        modal.classList.remove('open');
        onReelComplete();
    }, 2750);
}

function applyRoulettePassive(effect) {
    activeRoulettePassive = { ...effect };
    if (effect.id === 'r_n_line_fav' || effect.id === 'r_c_line_fav') {
        favoredLineKey = pickRandomLineKey();
    } else {
        favoredLineKey = null;
    }
    syncChaosScreenEffect();
    if (typeof activeBoardScene !== 'undefined' && activeBoardScene) {
        activeBoardScene.rebuildPropertyVisuals();
    }
    if (typeof renderSidePanels === 'function' && typeof gamePlayers !== 'undefined') {
        renderSidePanels(gamePlayers);
    }
}

function executeRouletteInstantEffect(effect, triggerPlayer, onDone) {
    const alive = typeof getAlivePlayers === 'function' ? getAlivePlayers() : [];

    if (effect.id === 'r_n_comeback') {
        if (alive.length < 2) {
            openTileModal({
                title: '💸 역전지원금 스킵',
                desc: '대상 플레이어가 부족하여 역전지원금이 스킵되었습니다.',
                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
            });
            return;
        }

        const maxMoney = Math.max(...alive.map((p) => p.money));
        const minMoney = Math.min(...alive.map((p) => p.money));

        if (maxMoney === minMoney) {
            openTileModal({
                title: '💸 역전지원금 스킵',
                desc: `1위(${maxMoney.toLocaleString()}만 원)와 꼴찌(${minMoney.toLocaleString()}만 원) 보유자금이 같아 역전지원금이 스킵되었습니다.`,
                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
            });
            return;
        }

        const richest = alive.find((p) => p.money === maxMoney);
        const poorest = alive.find((p) => p.money === minMoney);
        const levyAmount = Math.floor(richest.money * 0.1);

        richest.money -= levyAmount;
        poorest.money += levyAmount;
        if (levyAmount > 0) playSfx('playCoinGain');

        const richBankRes = evaluateBankruptcyOrMiracle(richest);
        renderSidePanels(gamePlayers);

        openTileModal({
            title: '💸 역전지원금 발동!',
            desc: `1위 ${richest.name}님에게서 ${levyAmount.toLocaleString()}만 원(10%)을 징수하여\n꼴찌 ${poorest.name}님에게 지급했습니다!${richBankRes.note}`,
            actions: [{
                label: '확인',
                variant: 'primary',
                onClick: () => {
                    if (!checkWinnerIfSingleSurvivor()) onDone();
                }
            }]
        });
        return;
    }

    if (effect.id === 'r_n_landlord') {
        const logs = [];
        let anyPaid = false;

        alive.forEach((p) => {
            const count = typeof getPlayerProperties === 'function' ? getPlayerProperties(p).length : 0;
            if (count > 0) {
                const bonus = count * 25;
                p.money += bonus;
                anyPaid = true;
                logs.push(`${p.name}: 보유 땅 ${count}곳 × 25만 = +${bonus.toLocaleString()}만 원`);
            } else {
                logs.push(`${p.name}: 보유 땅 없음 (0만 원)`);
            }
        });

        if (anyPaid) playSfx('playCoinGain');
        renderSidePanels(gamePlayers);

        openTileModal({
            title: '🏢 건물주 보너스 발동!',
            desc: logs.join('\n'),
            actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
        });
        return;
    }

    if (effect.id === 'r_c_meteor') {
        const ownedProps = (activeBoardScene && activeBoardScene.tiles32
            ? activeBoardScene.tiles32.filter((t) => t.type === 'property' && t.ownerId)
            : []);

        const shuffled = [...ownedProps].sort(() => Math.random() - 0.5);
        const targets = shuffled.slice(0, 5);

        targets.forEach((prop) => {
            prop.ownerId = null;
            prop.ownerColorPhaser = null;
            prop.color = prop.baseColor;
            prop.border = prop.baseBorder;
            prop.festivalMult = 1;
        });

        if (targets.length > 0) playSfx('playTollPay');
        if (activeBoardScene) activeBoardScene.rebuildPropertyVisuals();
        renderSidePanels(gamePlayers);

        const soldNames = targets.length > 0
            ? targets.map((t) => t.city).join(', ')
            : '매각할 소유 땅이 없었습니다.';

        openTileModal({
            title: '☄️ 메테오 발동!',
            desc: `랜덤으로 ${targets.length}개의 땅이 강제 매각되었습니다.\n${soldNames}`,
            actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
        });
        return;
    }

    if (effect.id === 'r_c_prism_all') {
        const startPlayer = (typeof getCurrentTurnPlayer === 'function' ? getCurrentTurnPlayer() : null) || triggerPlayer || alive[0];
        const startIdx = alive.findIndex((p) => p.id === startPlayer.id);
        const orderedTargets = [];

        for (let i = 0; i < alive.length; i++) {
            const idx = (Math.max(0, startIdx) + i) % alive.length;
            orderedTargets.push(alive[idx]);
        }

        const pickNextPrism = (queueIdx) => {
            if (queueIdx >= orderedTargets.length) {
                renderSidePanels(gamePlayers);
                if (!checkWinnerIfSingleSurvivor()) onDone();
                return;
            }
            const targetP = orderedTargets[queueIdx];
            if (targetP.bankrupted) {
                pickNextPrism(queueIdx + 1);
                return;
            }
            openAugmentSelectionModal(targetP, 'prism', () => {
                pickNextPrism(queueIdx + 1);
            });
        };

        openTileModal({
            title: '🌈 프리즘! 발동!',
            desc: `모든 생존 플레이어(${orderedTargets.map((p) => p.name).join(' → ')})가 순서대로 프리즘 증강을 하나씩 선택합니다.`,
            actions: [{
                label: '선택 시작',
                variant: 'primary',
                onClick: () => pickNextPrism(0)
            }]
        });
        return;
    }

    onDone();
}

function triggerRouletteSpin(source, triggerPlayer, onDone) {
    syncChaosScreenEffect();
    const effect = drawRouletteEffect(source);
    const phaseLabel = getRoulettePhaseLabel();

    const sourceTitleMap = {
        game_start: `🎲 게임 시작 ${phaseLabel} 룰렛`,
        turn_21: '🔥 21턴 돌입! 카오스 룰렛 발동',
        roulette_tile: `🎰 카오스 룰렛 칸 (${phaseLabel})`,
        roulette_ticket: `🎟️ 룰렛 티켓 (${phaseLabel})`
    };

    playRouletteBarReel(source, effect, () => {
        if (effect.kind === 'passive') {
            applyRoulettePassive(effect);
            const favoredDesc = favoredLineKey ? `\n선택된 라인: ${LINE_LABELS[favoredLineKey]}` : '';
            openTileModal({
                title: `${sourceTitleMap[source] || '🎰 카오스 룰렛'} · [패시브] ${effect.name}`,
                desc: `${effect.desc}${favoredDesc}\n(다음 카오스 룰렛 패시브 발동 시까지 유지됩니다.)`,
                actions: [{ label: '확인', variant: 'primary', onClick: onDone }]
            });
        } else {
            executeRouletteInstantEffect(effect, triggerPlayer, onDone);
        }
    });
}

function applyPropertyTaxOnTurnEnd(player, onDone) {
    if (!isRoulettePropertyTaxActive() || player.bankrupted) {
        onDone('');
        return;
    }

    const ownedCount = typeof getPlayerProperties === 'function' ? getPlayerProperties(player).length : 0;
    if (ownedCount <= 0) {
        onDone('');
        return;
    }

    const taxAmount = ownedCount * 20;
    const paid = Math.min(player.money, taxAmount);
    player.money -= paid;
    if (paid > 0) playSfx('playTollPay');

    const bankRes = evaluateBankruptcyOrMiracle(player);
    renderSidePanels(gamePlayers);

    onDone(`\n🧾 [재산세 고지서] 보유 땅 ${ownedCount}개 × 20만 원 = ${paid.toLocaleString()}만 원 납부${bankRes.note}`);
}

function handleFourDiceSumPenalty(player, onDone) {
    const penalty = 444;
    const actualPaid = Math.min(player.money, penalty);
    player.money -= actualPaid;
    playSfx('playTollPay');

    const bankRes = evaluateBankruptcyOrMiracle(player);
    renderSidePanels(gamePlayers);

    openTileModal({
        title: '4️⃣ 주사위 합 4! (-444만 원)',
        desc: `${player.name}님의 주사위 합이 4가 나와 ${actualPaid.toLocaleString()}만 원이 차감되었습니다!${bankRes.note}`,
        actions: [{
            label: '확인',
            variant: 'primary',
            onClick: () => {
                if (!checkWinnerIfSingleSurvivor()) onDone();
            }
        }]
    });
}

function recordPlayerTurnCompletedAndCheckRound(finishedPlayer, onContinue) {
    if (finishedPlayer && !finishedPlayer.bankrupted) {
        completedPlayersInRound.add(finishedPlayer.id);
    }

    const aliveIds = new Set(getAlivePlayers().map((p) => p.id));
    const allAliveDone = aliveIds.size > 0 && [...aliveIds].every((id) => completedPlayersInRound.has(id));

    if (!allAliveDone) {
        onContinue();
        return;
    }

    completedPlayersInRound.clear();
    currentRoundTurn += 1;
    syncChaosScreenEffect();

    if (currentRoundTurn === 21 && !chaosTriggeredAtTurn21) {
        chaosTriggeredAtTurn21 = true;
        triggerChaosFlashEffect();
        triggerRouletteSpin('turn_21', finishedPlayer, onContinue);
        return;
    }

    onContinue();
}

function getRouletteStatusSummaryHtml() {
    const phase = getRoulettePhase();
    const phaseText = phase === 'chaos' ? '카오스 상태 (21턴~)' : '노말 상태 (1~20턴)';
    const passiveText = activeRoulettePassive
        ? `${activeRoulettePassive.name}${favoredLineKey ? ` (${LINE_LABELS[favoredLineKey]})` : ''}`
        : '없음';

    return `
        <div class="roulette-hud-strip ${phase}" id="roulette-status-strip">
            <span class="roulette-turn-badge">전체 ${currentRoundTurn}턴</span>
            <span class="roulette-phase-badge ${phase}">${phaseText}</span>
            <span class="roulette-passive-text" title="${activeRoulettePassive ? activeRoulettePassive.desc : ''}">룰렛 패시브: ${passiveText}</span>
        </div>
    `;
}

ensureRouletteStylesAndOverlay();