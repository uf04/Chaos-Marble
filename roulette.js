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
let chaosTriggeredAtTurn11 = false;

function getRoulettePhase(turn = currentRoundTurn) {
    return turn >= 11 ? 'chaos' : 'normal';
}

function getRoulettePhaseLabel(turn = currentRoundTurn) {
    return getRoulettePhase(turn) === 'chaos' ? '카오스 상태' : '노말 상태';
}

function pickRandomLineKey() {
    return LINE_KEYS[Math.floor(Math.random() * LINE_KEYS.length)];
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
    chaosTriggeredAtTurn11 = false;
}

function drawRouletteEffect(source) {
    const phase = getRoulettePhase();
    const poolGroup = ROULETTE_POOLS[phase];
    const passiveOnly = source === 'game_start' || source === 'turn_11';

    const candidates = passiveOnly
        ? [...poolGroup.passives]
        : [...poolGroup.passives, ...poolGroup.instants];

    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    return { ...picked, phase };
}

function applyRoulettePassive(effect) {
    activeRoulettePassive = { ...effect };
    if (effect.id === 'r_n_line_fav' || effect.id === 'r_c_line_fav') {
        favoredLineKey = pickRandomLineKey();
    } else {
        favoredLineKey = null;
    }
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
    const effect = drawRouletteEffect(source);
    const phaseLabel = getRoulettePhaseLabel();
    const lineInfo = (effect.id === 'r_n_line_fav' || effect.id === 'r_c_line_fav')
        ? `\n대상 라인: ${LINE_LABELS[pickRandomLineKey()]}`
        : '';

    const sourceTitleMap = {
        game_start: `🎲 게임 시작 ${phaseLabel} 룰렛`,
        turn_11: '🌀 11턴 돌입! 카오스 룰렛 발동',
        roulette_tile: `🎰 카오스 룰렛 칸 (${phaseLabel})`,
        roulette_ticket: `🎟️ 룰렛 티켓 (${phaseLabel})`
    };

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

    if (currentRoundTurn === 11 && !chaosTriggeredAtTurn11) {
        chaosTriggeredAtTurn11 = true;
        triggerRouletteSpin('turn_11', finishedPlayer, onContinue);
        return;
    }

    onContinue();
}

function getRouletteStatusSummaryHtml() {
    const phase = getRoulettePhase();
    const phaseText = phase === 'chaos' ? '카오스 상태 (11턴~)' : '노말 상태 (1~10턴)';
    const passiveText = activeRoulettePassive
        ? `${activeRoulettePassive.name}${favoredLineKey ? ` (${LINE_LABELS[favoredLineKey]})` : ''}`
        : '없음';

    return `
        <div class="roulette-hud-strip" id="roulette-status-strip">
            <span class="roulette-turn-badge">전체 ${currentRoundTurn}턴</span>
            <span class="roulette-phase-badge ${phase}">${phaseText}</span>
            <span class="roulette-passive-text" title="${activeRoulettePassive ? activeRoulettePassive.desc : ''}">룰렛 패시브: ${passiveText}</span>
        </div>
    `;
}