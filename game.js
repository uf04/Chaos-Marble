const SERVER_URL = sessionStorage.getItem('chaosMarbleServerUrl') || 'http://localhost:3000';
const roomCode = sessionStorage.getItem('chaosMarbleRoomCode') || 'TEST';
const myNickname = sessionStorage.getItem('chaosMarbleNickname') || '플레이어';
const savedPlayers = JSON.parse(sessionStorage.getItem('chaosMarblePlayers') || '[]');

document.getElementById('hud-room-code').innerText = `ROOM: ${roomCode}`;

function playSfx(methodName, ...args) {
    try {
        if (typeof soundFX !== 'undefined' && soundFX && typeof soundFX[methodName] === 'function') {
            soundFX[methodName](...args);
        }
    } catch (e) {}
}

function createInitialGamePlayers(rawPlayers) {
    const baseList = rawPlayers.length > 0
        ? rawPlayers
        : [
            { name: myNickname, isHost: true },
            { name: '민수', isHost: false },
            { name: '지훈', isHost: false },
            { name: '현우', isHost: false }
        ];

    const startingMoney = getStartingMoneyByCount(baseList.length);

    return baseList.map((p, idx) => {
        const palette = PLAYER_COLORS[idx % PLAYER_COLORS.length];
        return {
            id: `p_${idx + 1}`,
            name: p.name,
            isHost: !!p.isHost,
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
            miracleCoins: 0,
            nextRollTriple: false,
            nextRollDouble: false,
            jailRelayLeft: 0,
            bankrupted: false
        };
    });
}

let gamePlayers = createInitialGamePlayers(savedPlayers);
let currentTurnOrder = 1;
let isBusy = false;
let isGameOver = false;
let activeBoardScene = null;
let redCarpetTiles = new Map();
let miracleSelectedInGame = false;

function getAlivePlayers() {
    return gamePlayers.filter((p) => !p.bankrupted);
}

/**
 * 파산 시 플레이어가 소유한 모든 땅을 매각(초기화)하고 보드 그래픽을 갱신
 * @returns {string[]} 매각된 도시명 배열
 */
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

/**
 * 보유 자금이 0 이하일 때 파산/탈락(보유 땅 전량 매각 포함) 또는 구사일생(50만 원 + 출발지 부활 + 코인 1개) 처리
 * @returns {{ status: 'ok' | 'revived' | 'bankrupted', note: string }}
 */
function evaluateBankruptcyOrMiracle(player, { grantReviveCoin = true } = {}) {
    if (player.bankrupted) {
        return { status: 'bankrupted', note: '' };
    }
    if (player.money > 0) {
        return { status: 'ok', note: '' };
    }

    const miracleIdx = player.holds.findIndex((h) => h.id === 'p_miracle');
    if (miracleIdx >= 0) {
        player.holds.splice(miracleIdx, 1);
        if (grantReviveCoin) {
            player.miracleCoins += 1;
        }
        player.money = 50;
        player.tileIndex = 0;
        player.jailTurns = 0;
        player.pendingDoor = false;
        playSfx('playAugmentSelect');
        if (activeBoardScene) {
            activeBoardScene.teleportPlayerToTile(player, 0, { grantLapSalary: false });
        }
        renderSidePanels(gamePlayers);
        return {
            status: 'revived',
            note: `\n🔥 [구사일생] 발동! (부활 코인 +1 · 보유 ${player.miracleCoins}개) 50만 원을 가지고 출발 지점에서 부활했습니다!`
        };
    }

    player.money = 0;
    player.bankrupted = true;
    player.jailTurns = 0;
    player.pendingDoor = false;
    player.nextRollDouble = false;
    player.nextRollTriple = false;

    const soldCities = releasePlayerProperties(player);
    const soldText = soldCities.length > 0
        ? `\n🏚️ 보유 땅 ${soldCities.length}곳(${soldCities.join(', ')})이 모두 매각되어 주인 없는 땅으로 돌아갑니다.`
        : `\n🏚️ 매각할 보유 땅이 없었습니다.`;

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
    const alive = getAlivePlayers();
    if (alive.length === 1 && !isGameOver) {
        isGameOver = true;
        isBusy = true;
        const winner = alive[0];
        updateTurnBanner(`🏆 최종 우승: ${winner.order}순서(${winner.name})!`);
        openTileModal({
            title: '🏆 게임 종료 · 최종 우승!',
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
    return player.passives.some((a) => a.id === passiveId);
}

function getPlayerSalary(player) {
    if (hasPassive(player, 'g_promotion')) return 150;
    if (hasPassive(player, 's_worker')) return 120;
    return BASE_SALARY;
}

function getCurrentTurnPlayer() {
    const found = gamePlayers.find((p) => p.order === currentTurnOrder);
    if (found && !found.bankrupted) return found;
    return getAlivePlayers()[0] || gamePlayers[0];
}

function getPlayerById(playerId) {
    return gamePlayers.find((p) => p.id === playerId) || null;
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
    if (tile.y === 0) return 'right';
    if (tile.x === 8) return 'top';
    if (tile.y === 8) return 'left';
    if (tile.x === 0) return 'bottom';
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

    rollBtn.classList.remove('door-mode');

    if (extraText) {
        banner.innerText = extraText;
    } else if (isBusy) {
        banner.innerText = `${turnPlayer.order}순서(${turnPlayer.name}) 진행 중...`;
    } else if (turnPlayer.pendingDoor) {
        banner.innerText = `${turnPlayer.order}순서(${turnPlayer.name}) 어디로든 문 이동 턴!`;
    } else if (turnPlayer.jailTurns > 0) {
        banner.innerText = `${turnPlayer.order}순서(${turnPlayer.name}) 감옥 수감 중 (더블 시 탈출 · 남은 기회 ${turnPlayer.jailTurns}턴)`;
    } else {
        const buffTags = [];
        if (turnPlayer.nextRollDouble) buffTags.push('확정 더블');
        if (turnPlayer.nextRollTriple) buffTags.push('주사위 3개');
        const buffStr = buffTags.length > 0 ? ` [${buffTags.join(', ')}]` : '';
        banner.innerText = `${turnPlayer.order}순서(${turnPlayer.name}) 턴${buffStr} · 주사위를 굴려주세요`;
    }

    if (turnPlayer.pendingDoor) {
        rollBtn.innerText = '어디로든 문 이동하기';
        rollBtn.classList.add('door-mode');
    } else if (turnPlayer.jailTurns > 0) {
        rollBtn.innerText = `탈출 주사위 굴리기 (${turnPlayer.jailTurns}턴 남음)`;
    } else {
        rollBtn.innerText = '주사위 굴리기';
    }

    rollBtn.disabled = isBusy || isGameOver;
}

function renderOpponentSlot(opp) {
    if (!opp) {
        return `<div class="opponent-slot empty-slot" aria-hidden="true"></div>`;
    }

    const isTurn = !opp.bankrupted && opp.order === currentTurnOrder;
    const passivesHtml = opp.passives.length > 0
        ? opp.passives.map((p) => `<span class="passive-mini-tag" title="${p.name}: ${p.desc}">${p.name}</span>`).join('')
        : `<span class="empty-aug-hint">장착된 패시브 없음</span>`;

    const secretHoldsHtml = opp.holds.length > 0
        ? opp.holds.map((aug) => `
            <div class="secret-aug-chip ${aug.tier}" title="${AUGMENT_TIER_LABEL[aug.tier]} 보유 증강 (비공개)">?</div>
        `).join('')
        : `<span class="empty-aug-hint">보유 카드 없음</span>`;

    const statusBadges = [];
    if (opp.bankrupted) statusBadges.push(`<span class="status-tag-pill bankrupt">파산 탈락</span>`);
    if (opp.jailTurns > 0) statusBadges.push(`<span class="status-tag-pill">감옥 ${opp.jailTurns}</span>`);
    if (opp.pendingDoor) statusBadges.push(`<span class="status-tag-pill door">문 대기</span>`);
    if (opp.barrierCount > 0) statusBadges.push(`<span class="status-tag-pill shield">결계 ${opp.barrierCount}</span>`);
    if (opp.miracleCoins > 0) statusBadges.push(`<span class="status-tag-pill shield">부활코인 ${opp.miracleCoins}</span>`);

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
                    <span class="money-value">${opp.bankrupted ? '탈락' : `${opp.money.toLocaleString()}만`}</span>
                </div>
                <div class="opp-aug-section">
                    <div class="secret-augments-row">
                        <span class="secret-aug-label">패시브(${opp.passives.length}/2):</span>
                        ${passivesHtml}
                    </div>
                    <div class="secret-augments-row">
                        <span class="secret-aug-label">보유(${opp.holds.length}/4):</span>
                        ${secretHoldsHtml}
                    </div>
                </div>
            </article>
        </div>
    `;
}

function renderSidePanels(players) {
    const turnPlayer = getCurrentTurnPlayer();
    const me = players.find((p) => p.name === myNickname) || players[0];
    const opponents = players.filter((p) => p !== me).slice(0, 3);

    const myBadge = document.getElementById('my-pawn-badge');
    myBadge.style.background = me.colorHex;
    myBadge.innerText = me.order;

    const statusTags = [];
    if (me.bankrupted) statusTags.push('파산 탈락');
    if (me.jailTurns > 0) statusTags.push(`감옥 ${me.jailTurns}턴`);
    if (me.pendingDoor) statusTags.push('문 대기');
    if (me.barrierCount > 0) statusTags.push(`결계 ${me.barrierCount}회`);
    if (me.miracleCoins > 0) statusTags.push(`부활코인 ${me.miracleCoins}개`);
    const statusSuffix = statusTags.length > 0 ? ` [${statusTags.join(', ')}]` : '';

    const myCardEl = document.getElementById('my-profile-card');
    myCardEl.style.borderColor = me.colorHex;
    myCardEl.classList.toggle('bankrupted', !!me.bankrupted);

    document.getElementById('my-name-display').innerText = `${me.name}${me.isHost ? ' (방장)' : ''}${statusSuffix}`;
    document.getElementById('my-order-display').innerText = `${me.order}순서`;
    document.getElementById('my-money-display').innerText = me.bankrupted ? '파산 탈락' : `${me.money.toLocaleString()}만`;

    const slotOwner = turnPlayer;
    const myAugListEl = document.getElementById('my-augments-list');
    document.getElementById('my-aug-count').innerText = `${slotOwner.name} · 패시브 ${slotOwner.passives.length}/${MAX_PASSIVES} · 보유 ${slotOwner.holds.length}/${MAX_HOLDS}`;

    let html = `<div class="aug-sub-title">🛡️ 패시브 슬롯 (${slotOwner.passives.length}/${MAX_PASSIVES})</div>`;
    if (slotOwner.passives.length === 0) {
        html += `<div class="empty-aug-hint" style="padding:4px 6px;">장착된 패시브 증강이 없습니다.</div>`;
    } else {
        html += slotOwner.passives.map((aug) => `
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

    html += `<div class="aug-sub-title" style="margin-top:4px;">🃏 보유 카드 (${slotOwner.holds.length}/${MAX_HOLDS})</div>`;
    if (slotOwner.holds.length === 0) {
        html += `<div class="empty-aug-hint" style="padding:4px 6px;">보유 중인 증강 카드가 없습니다.</div>`;
    } else {
        html += slotOwner.holds.map((aug, idx) => `
            <div class="my-aug-card ${aug.tier}">
                <div class="my-aug-top">
                    <span class="my-aug-name">${aug.name}</span>
                    <div class="my-aug-badges">
                        <span class="my-aug-tier-tag">${AUGMENT_TIER_LABEL[aug.tier]}</span>
                        <button type="button" class="use-hold-btn" onclick="useHoldAugment(${idx})">사용</button>
                    </div>
                </div>
                <div class="my-aug-desc">${aug.desc}</div>
            </div>
        `).join('');
    }

    myAugListEl.innerHTML = html;

    const fixedSlotsHtml = [0, 1, 2]
        .map((slotIdx) => renderOpponentSlot(opponents[slotIdx] || null))
        .join('');

    const oppContainer = document.getElementById('opponents-container');
    oppContainer.innerHTML = `
        <div class="panel-section-title">상대 플레이어 (${opponents.length}/3명)</div>
        <div class="opponents-cards-wrap">
            ${fixedSlotsHtml}
        </div>
    `;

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
}

const socket = io(SERVER_URL);
socket.on('connect', () => {
    if (roomCode !== 'TEST') {
        socket.emit('joinGameSession', { roomCode, nickname: myNickname });
    }
});

socket.on('gameSessionSynced', ({ players }) => {
    if (players && players.length > 0 && !isBusy) {
        gamePlayers = createInitialGamePlayers(players);
        currentTurnOrder = 1;
        isGameOver = false;
        miracleSelectedInGame = false;
        redCarpetTiles.clear();
        renderSidePanels(gamePlayers);
        if (activeBoardScene) {
            activeBoardScene.rebuildRedCarpets();
            activeBoardScene.rebuildPropertyVisuals();
            activeBoardScene.rebuildPawns();
        }
    }
});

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
            g.fillRect(cx - s(6.5), cy + s(0.2), s(13.0), s(3.6));
            g.fillRect(cx - s(4.0), cy - s(3.4), s(8.0), s(3.6));
            g.fillRect(cx - s(2.2), cy - s(6.4), s(4.4), s(3.0));
            break;
        case 'monas_tower':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(6.4), cy + s(3.6), s(12.8), s(3.9));
            g.fillRect(cx - s(2.1), cy - s(7.2), s(4.2), s(10.8));
            g.fillStyle(0xf1c40f, 1);
            g.fillCircle(cx, cy - s(9.0), s(2.2));
            break;
        case 'wat_arun':
            g.fillStyle(c, 1);
            g.fillTriangle(cx, cy - s(10.5), cx - s(5.2), cy + s(7.5), cx + s(5.2), cy + s(7.5));
            g.fillTriangle(cx - s(5.6), cy - s(3.0), cx - s(8.6), cy + s(7.5), cx - s(2.6), cy + s(7.5));
            g.fillTriangle(cx + s(5.6), cy - s(3.0), cx + s(2.6), cy + s(7.5), cx + s(8.6), cy + s(7.5));
            break;
        case 'halong_rock':
            g.fillStyle(c, 1);
            g.fillTriangle(cx - s(2.6), cy - s(8.2), cx - s(8.2), cy + s(6.5), cx + s(2.6), cy + s(6.5));
            g.fillTriangle(cx + s(3.4), cy - s(5.2), cx - s(1.0), cy + s(6.5), cx + s(8.2), cy + s(6.5));
            g.lineStyle(1.8 * scale, 0x3498db, 0.9);
            g.lineBetween(cx - s(9), cy + s(7.2), cx + s(9), cy + s(7.2));
            break;
        case 'fort_arch':
            g.fillStyle(c, 1);
            g.fillRoundedRect(cx - s(8.2), cy - s(4.8), s(16.4), s(12.3), s(2));
            g.fillStyle(white, 0.9);
            g.fillCircle(cx, cy + s(1.6), s(3.4));
            g.fillRect(cx - s(3.4), cy + s(1.6), s(6.8), s(5.9));
            break;
        case 'peak_tower':
            g.fillStyle(c, 1);
            g.fillRect(cx - s(3.8), cy - s(1.8), s(7.6), s(9.3));
            g.fillTriangle(cx - s(8.6), cy - s(6.2), cx + s(8.6), cy - s(6.2), cx, cy - s(1.2));
            break;
        default:
            g.fillStyle(c, 1);
            g.fillRect(cx - s(5.5), cy - s(5.5), s(11), s(11));
            break;
    }

    g.lineStyle(1.4 * scale, dark, 0.85);
    g.strokeCircle(cx, cy, s(12.5));
    return g;
}

class BoardScene extends Phaser.Scene {
    constructor() {
        super('BoardScene');
        this.tiles32 = [];
        this.pawnContainers = {};
        this.propertyContainers = {};
        this.redCarpetContainer = null;
        this.boardOriginX = 0;
        this.boardOriginY = 0;
        this.cellSize = 0;
    }

    gridToPixel(gx, gy) {
        const visualRow = 8 - gy;
        const left = this.boardOriginX + gx * this.cellSize;
        const top = this.boardOriginY + visualRow * this.cellSize;
        return {
            left,
            top,
            centerX: left + this.cellSize / 2,
            centerY: top + this.cellSize / 2
        };
    }

    create() {
        activeBoardScene = this;
        const width = this.scale.width;
        const height = this.scale.height;

        const boardSide = Math.min(width, height) - 12;
        this.cellSize = boardSide / 9;
        this.boardOriginX = (width - boardSide) / 2;
        this.boardOriginY = (height - boardSide) / 2;

        const frame = this.add.graphics();
        frame.fillStyle(0xfffaf0, 1);
        frame.fillRoundedRect(this.boardOriginX - 5, this.boardOriginY - 5, boardSide + 10, boardSide + 10, 16);
        frame.lineStyle(4, 0xe67e22, 1);
        frame.strokeRoundedRect(this.boardOriginX - 5, this.boardOriginY - 5, boardSide + 10, boardSide + 10, 16);

        const innerLeft = this.boardOriginX + this.cellSize;
        const innerTop = this.boardOriginY + this.cellSize;
        const innerSize = this.cellSize * 7;

        const innerField = this.add.graphics();
        innerField.fillStyle(0xfef9e7, 1);
        innerField.fillRoundedRect(innerLeft + 4, innerTop + 4, innerSize - 8, innerSize - 8, 12);
        innerField.lineStyle(2, 0xf5cba7, 1);
        innerField.strokeRoundedRect(innerLeft + 4, innerTop + 4, innerSize - 8, innerSize - 8, 12);

        const centerX = innerLeft + innerSize / 2;
        const centerY = innerTop + innerSize / 2;

        this.add.text(centerX, centerY - 22, 'CHAOS MARBLE', {
            fontFamily: 'Jua',
            fontSize: `${Math.max(24, Math.round(innerSize * 0.095))}px`,
            color: '#d35400',
            stroke: '#ffffff',
            strokeThickness: 6
        }).setOrigin(0.5);

        this.add.text(centerX, centerY + 22, '주사위를 굴려 증강을 모으세요!', {
            fontFamily: 'Jua',
            fontSize: `${Math.max(13, Math.round(innerSize * 0.042))}px`,
            color: '#7f8c8d'
        }).setOrigin(0.5);

        this.tiles32 = buildOuterTiles32();
        this.tiles32.forEach((tile) => {
            const pos = this.gridToPixel(tile.x, tile.y);

            if (tile.type === 'augment') {
                renderShinyAugmentTile(this, tile, pos, this.cellSize);
            } else if (tile.type === 'property') {
                this.renderPropertyTile(tile, pos);
            } else {
                const cell = this.add.graphics();
                cell.fillStyle(tile.color, 1);
                cell.fillRoundedRect(pos.left + 2, pos.top + 2, this.cellSize - 4, this.cellSize - 4, 7);
                cell.lineStyle(2.5, tile.border, 1);
                cell.strokeRoundedRect(pos.left + 2, pos.top + 2, this.cellSize - 4, this.cellSize - 4, 7);

                if (tile.type === 'corner' && tile.cornerKey !== 'start') {
                    drawCornerGraphic(this, tile.cornerKey, pos.centerX, pos.centerY - this.cellSize * 0.11, this.cellSize);
                    this.add.text(pos.centerX, pos.top + this.cellSize * 0.77, tile.label, {
                        fontFamily: 'Jua',
                        fontSize: `${Math.max(10, Math.round(this.cellSize * 0.15))}px`,
                        color: '#2c3e50',
                        align: 'center',
                        stroke: '#ffffff',
                        strokeThickness: 3
                    }).setOrigin(0.5);
                } else if (tile.type === 'corner' && tile.cornerKey === 'start') {
                    this.add.text(pos.centerX, pos.centerY - this.cellSize * 0.12, tile.label, {
                        fontFamily: 'Jua',
                        fontSize: `${Math.max(14, Math.round(this.cellSize * 0.21))}px`,
                        color: '#ffffff',
                        align: 'center',
                        stroke: '#1e8449',
                        strokeThickness: 3.5
                    }).setOrigin(0.5);

                    drawStartLeftArrow(this, pos.centerX, pos.centerY + this.cellSize * 0.22, this.cellSize);
                } else {
                    this.add.text(pos.centerX, pos.centerY, tile.label, {
                        fontFamily: 'Jua',
                        fontSize: '12px',
                        color: tile.textColor || '#2c3e50',
                        align: 'center'
                    }).setOrigin(0.5);
                }
            }
        });

        this.redCarpetContainer = this.add.container(0, 0);
        this.rebuildRedCarpets();
        this.rebuildPawns();
    }

    renderPropertyTile(tile, pos) {
        if (this.propertyContainers[tile.index]) {
            this.propertyContainers[tile.index].destroy();
        }

        const container = this.add.container(0, 0);
        const owner = tile.ownerId ? getPlayerById(tile.ownerId) : null;
        const fillHex = (owner && !owner.bankrupted)
            ? blendColorWithWhite(tile.ownerColorPhaser, 0.76)
            : tile.baseColor;
        const borderHex = (owner && !owner.bankrupted) ? tile.ownerColorPhaser : tile.baseBorder;

        const cell = this.add.graphics();
        cell.fillStyle(fillHex, 1);
        cell.fillRoundedRect(pos.left + 2, pos.top + 2, this.cellSize - 4, this.cellSize - 4, 7);
        cell.lineStyle((owner && !owner.bankrupted) ? 3 : 2, borderHex, 1);
        cell.strokeRoundedRect(pos.left + 2, pos.top + 2, this.cellSize - 4, this.cellSize - 4, 7);
        container.add(cell);

        const cityFontSize = Math.max(10, Math.round(this.cellSize * 0.145));
        const cityText = this.add.text(pos.centerX, pos.top + this.cellSize * 0.18, tile.city, {
            fontFamily: 'Jua',
            fontSize: `${cityFontSize}px`,
            color: '#1f2d3d',
            align: 'center',
            stroke: '#ffffff',
            strokeThickness: 2
        }).setOrigin(0.5);
        container.add(cityText);

        if (owner && !owner.bankrupted) {
            const landmarkScale = Math.max(0.72, this.cellSize / 76);
            const landmarkGraphic = drawOwnedLandmarkGraphic(
                this,
                tile.icon,
                pos.centerX,
                pos.centerY + this.cellSize * 0.02,
                tile.ownerColorPhaser,
                landmarkScale
            );
            container.add(landmarkGraphic);

            const { multiplier } = getPropertyMultiplierBreakdown(tile, owner);
            if (multiplier > 1) {
                const badgeW = Math.max(22, this.cellSize * 0.34);
                const badgeH = Math.max(13, this.cellSize * 0.19);
                const bx = pos.left + this.cellSize - badgeW - 3;
                const by = pos.top + this.cellSize - badgeH - 3;

                const badgeBg = this.add.graphics();
                badgeBg.fillStyle(0xe74c3c, 1);
                badgeBg.fillRoundedRect(bx, by, badgeW, badgeH, 4);
                badgeBg.lineStyle(1.2, 0xffffff, 1);
                badgeBg.strokeRoundedRect(bx, by, badgeW, badgeH, 4);
                container.add(badgeBg);

                const multText = this.add.text(bx + badgeW / 2, by + badgeH / 2, `x${multiplier}`, {
                    fontFamily: 'Jua',
                    fontSize: `${Math.max(9, Math.round(this.cellSize * 0.125))}px`,
                    color: '#ffffff'
                }).setOrigin(0.5);
                container.add(multText);
            }
        }

        const bottomLabel = (owner && !owner.bankrupted)
            ? `${calculatePropertyToll(tile, owner)}만`
            : `${tile.price}만`;
        const priceFontSize = Math.max(9, Math.round(this.cellSize * 0.13));
        const priceText = this.add.text(pos.centerX, pos.top + this.cellSize * 0.84, bottomLabel, {
            fontFamily: 'Jua',
            fontSize: `${priceFontSize}px`,
            color: (owner && !owner.bankrupted) ? '#c0392b' : '#5d6d7e',
            align: 'center',
            stroke: '#ffffff',
            strokeThickness: 2
        }).setOrigin(0.5);
        container.add(priceText);

        this.propertyContainers[tile.index] = container;
    }

    rebuildPropertyVisuals() {
        this.tiles32.forEach((tile) => {
            if (tile.type === 'property') {
                const pos = this.gridToPixel(tile.x, tile.y);
                this.renderPropertyTile(tile, pos);
            }
        });
        this.rebuildPawns();
    }

    rebuildRedCarpets() {
        if (!this.redCarpetContainer) return;
        this.redCarpetContainer.removeAll(true);

        redCarpetTiles.forEach((ownerId, tileIndex) => {
            const tile = this.tiles32[tileIndex];
            const owner = getPlayerById(ownerId);
            if (!tile || !owner || owner.bankrupted) return;
            const pos = this.gridToPixel(tile.x, tile.y);
            const g = this.add.graphics();
            g.lineStyle(3.5, owner.colorPhaser, 0.95);
            g.strokeRoundedRect(pos.left + 5, pos.top + 5, this.cellSize - 10, this.cellSize - 10, 6);
            this.redCarpetContainer.add(g);
        });
    }

    getPawnOffset(order) {
        const d = this.cellSize * 0.19;
        const offsets = [
            { dx: -d, dy: -d },
            { dx: d,  dy: -d },
            { dx: -d, dy: d },
            { dx: d,  dy: d }
        ];
        return offsets[(order - 1) % offsets.length];
    }

    rebuildPawns() {
        Object.values(this.pawnContainers).forEach((c) => c.destroy());
        this.pawnContainers = {};

        gamePlayers.forEach((player) => {
            if (player.bankrupted) return;

            const tile = this.tiles32[player.tileIndex] || this.tiles32[0];
            const pos = this.gridToPixel(tile.x, tile.y);
            const offset = this.getPawnOffset(player.order);

            const radius = Math.max(10, this.cellSize * 0.165);
            const container = this.add.container(pos.centerX + offset.dx, pos.centerY + offset.dy);

            const shadow = this.add.circle(0, 2, radius, 0x000000, 0.25);
            const body = this.add.circle(0, 0, radius, player.colorPhaser, 1);
            body.setStrokeStyle(2.5, 0xffffff, 1);

            const numText = this.add.text(0, 0, `${player.order}`, {
                fontFamily: 'Jua',
                fontSize: `${Math.max(11, Math.round(radius * 1.15))}px`,
                color: '#ffffff',
                stroke: '#1f2d3d',
                strokeThickness: 2
            }).setOrigin(0.5);

            container.add([shadow, body, numText]);
            container.setDepth(20 + player.order);
            this.pawnContainers[player.id] = container;
        });
    }

    animateMovePlayer(player, steps, onComplete) {
        const totalTiles = this.tiles32.length;
        const stepQueue = [];
        for (let i = 1; i <= steps; i++) {
            stepQueue.push((player.tileIndex + i) % totalTiles);
        }

        const passedStart = (player.tileIndex + steps) >= totalTiles;
        const pawn = this.pawnContainers[player.id];
        const offset = this.getPawnOffset(player.order);
        const pathVisited = [];

        const runNextStep = (idx) => {
            if (idx >= stepQueue.length) {
                if (passedStart) {
                    const salary = getPlayerSalary(player);
                    player.money += salary;
                    playSfx('playSalary');
                    renderSidePanels(gamePlayers);
                }
                if (onComplete) onComplete({ passedStart, pathVisited });
                return;
            }

            const nextTileIndex = stepQueue[idx];
            player.tileIndex = nextTileIndex;
            pathVisited.push(nextTileIndex);
            const targetTile = this.tiles32[nextTileIndex];
            const pos = this.gridToPixel(targetTile.x, targetTile.y);
            playSfx('playStep');

            this.tweens.add({
                targets: pawn,
                x: pos.centerX + offset.dx,
                y: pos.centerY + offset.dy,
                duration: 140,
                ease: 'Quad.easeOut',
                onComplete: () => runNextStep(idx + 1)
            });
        };

        runNextStep(0);
    }

    teleportPlayerToTile(player, targetTileIndex, { grantLapSalary = false, onComplete = null } = {}) {
        const totalTiles = this.tiles32.length;
        if (grantLapSalary && targetTileIndex < player.tileIndex) {
            const salary = getPlayerSalary(player);
            player.money += salary;
            playSfx('playSalary');
            renderSidePanels(gamePlayers);
        }
        player.tileIndex = (targetTileIndex + totalTiles) % totalTiles;
        const targetTile = this.tiles32[player.tileIndex];
        const pos = this.gridToPixel(targetTile.x, targetTile.y);
        const offset = this.getPawnOffset(player.order);
        const pawn = this.pawnContainers[player.id];

        if (!pawn) {
            if (onComplete) onComplete();
            return;
        }

        this.tweens.add({
            targets: pawn,
            x: pos.centerX + offset.dx,
            y: pos.centerY + offset.dy,
            duration: 260,
            ease: 'Back.easeOut',
            onComplete: () => {
                if (onComplete) onComplete();
            }
        });
    }
}

function getNextActivePlayer() {
    const total = gamePlayers.length;
    for (let i = 1; i <= total; i++) {
        const candidateOrder = ((currentTurnOrder - 1 + i) % total) + 1;
        const candidate = gamePlayers.find((p) => p.order === candidateOrder);
        if (candidate && !candidate.bankrupted) {
            return candidate;
        }
    }
    return getAlivePlayers()[0] || gamePlayers[0];
}

function advanceTurn(extraTurn = false) {
    if (checkWinnerIfSingleSurvivor()) return;

    const currentPlayer = getCurrentTurnPlayer();
    if (!extraTurn || currentPlayer.bankrupted) {
        const nextPlayer = getNextActivePlayer();
        currentTurnOrder = nextPlayer.order;
    }
    isBusy = false;
    renderSidePanels(gamePlayers);
}

function checkTargetBlockedByDefense(targetPlayer, sourceActorName, effectLabel, onProceed) {
    if (!targetPlayer || targetPlayer.bankrupted) {
        onProceed();
        return;
    }

    if (targetPlayer.barrierCount > 0) {
        targetPlayer.barrierCount -= 1;
        playSfx('playShieldBlock');
        renderSidePanels(gamePlayers);
        openTileModal({
            title: '🛡️ 빛의 결계 발동!',
            desc: `${targetPlayer.name}님의 [빛의 결계]가 ${sourceActorName}의 [${effectLabel}] 효과를 막아냈습니다!\n(남은 결계 방어 횟수: ${targetPlayer.barrierCount}회)`,
            actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(false) }]
        });
        return;
    }

    const shieldIdx = targetPlayer.holds.findIndex((h) => h.id === 's_shield');
    if (shieldIdx >= 0) {
        openTileModal({
            title: '🛡️ 방어막 사용 여부',
            desc: `${sourceActorName}님이 [${effectLabel}] 효과를 사용했습니다.\n${targetPlayer.name}님의 보유 카드 [방어막]을 사용해 무효화할까요?`,
            actions: [
                {
                    label: '방어막 사용 (무효화)',
                    variant: 'primary',
                    onClick: () => {
                        targetPlayer.holds.splice(shieldIdx, 1);
                        playSfx('playShieldBlock');
                        renderSidePanels(gamePlayers);
                        openTileModal({
                            title: '🛡️ 방어 성공!',
                            desc: `${targetPlayer.name}님이 [방어막]으로 [${effectLabel}] 효과를 무효화했습니다!`,
                            actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(false) }]
                        });
                    }
                },
                {
                    label: '사용 안 함',
                    variant: 'secondary',
                    onClick: () => onProceed()
                }
            ]
        });
        return;
    }

    onProceed();
}

function sendPlayerToJail(targetPlayer, reasonText, afterJailCallback) {
    if (!targetPlayer || targetPlayer.bankrupted) {
        if (afterJailCallback) afterJailCallback();
        return;
    }

    if (targetPlayer.barrierCount > 0) {
        targetPlayer.barrierCount -= 1;
        playSfx('playShieldBlock');
        renderSidePanels(gamePlayers);
        openTileModal({
            title: '🛡️ 빛의 결계로 감옥 면제!',
            desc: `${targetPlayer.name}님의 [빛의 결계]가 감옥 이동을 막아냈습니다! (남은 결계 ${targetPlayer.barrierCount}회)`,
            actions: [{ label: '확인', variant: 'primary', onClick: () => { if (afterJailCallback) afterJailCallback(); } }]
        });
        return;
    }

    const jailTileIndex = activeBoardScene.tiles32.findIndex((t) => t.cornerKey === 'jail');
    targetPlayer.jailTurns = 3;
    playSfx('playJailAlarm');
    renderSidePanels(gamePlayers);

    activeBoardScene.teleportPlayerToTile(targetPlayer, jailTileIndex, {
        grantLapSalary: false,
        onComplete: () => {
            openTileModal({
                title: '⛓️ 감옥 수감!',
                desc: `${reasonText}\n${targetPlayer.name}님이 감옥으로 이동하여 최대 3턴 동안 갇힙니다. (주사위 더블 시 즉시 탈출)`,
                actions: [{ label: '확인', variant: 'primary', onClick: () => { if (afterJailCallback) afterJailCallback(); } }]
            });
        }
    });
}

function onPlayerReleasedFromJail(player, doneCallback) {
    if (player.jailRelayLeft > 0) {
        const relayRemaining = player.jailRelayLeft - 1;
        player.jailRelayLeft = 0;

        if (relayRemaining > 0) {
            const alive = getAlivePlayers();
            const curAliveIdx = alive.findIndex((p) => p.id === player.id);
            const nextTarget = alive[(curAliveIdx + 1) % alive.length];
            if (nextTarget && nextTarget.id !== player.id) {
                nextTarget.jailRelayLeft = relayRemaining;
                sendPlayerToJail(
                    nextTarget,
                    `🔗 [감옥 릴레이] 전이! ${player.name}님이 탈출하면서 다음 순서인 ${nextTarget.name}님이 감옥으로 끌려갑니다! (남은 릴레이 ${relayRemaining}명)`,
                    doneCallback
                );
                return;
            }
        }
    }
    if (doneCallback) doneCallback();
}

function pickRandomAugments(tier, count = 2, excludeIds = []) {
    const pool = (AUGMENT_POOL[tier] || AUGMENT_POOL.silver).filter((item) => {
        if (excludeIds.includes(item.id)) return false;
        if (item.id === 'p_miracle' && miracleSelectedInGame) return false;
        return true;
    });

    const available = [...pool];
    const picked = [];

    while (picked.length < count && available.length > 0) {
        const totalWeight = available.reduce((sum, item) => sum + (item.weight ?? 1), 0);
        let r = Math.random() * totalWeight;
        let chosenIdx = available.length - 1;

        for (let i = 0; i < available.length; i++) {
            r -= (available[i].weight ?? 1);
            if (r <= 0) {
                chosenIdx = i;
                break;
            }
        }

        const [chosen] = available.splice(chosenIdx, 1);
        picked.push({ ...chosen });
    }

    return picked;
}

function openAugmentSelectionModal(player, tier, extraTurn, rerollsLeft = 2) {
    const choices = pickRandomAugments(tier, 2);
    const hasRerollCard = player.holds.some((h) => h.id === 's_reroll');
    const canReroll = hasRerollCard && rerollsLeft > 0;

    const mappedChoices = choices.map((aug) => ({
        ...aug,
        onSelect: (selected) => {
            closeTileModal();
            applyChosenAugment(player, selected, extraTurn);
        }
    }));

    const actions = [];
    if (canReroll) {
        actions.push({
            label: `🔄 증강 리롤 (${rerollsLeft}회 남음)`,
            variant: 'warning',
            onClick: () => {
                if (rerollsLeft === 2) {
                    const idx = player.holds.findIndex((h) => h.id === 's_reroll');
                    if (idx >= 0) player.holds.splice(idx, 1);
                    renderSidePanels(gamePlayers);
                }
                openAugmentSelectionModal(player, tier, extraTurn, rerollsLeft - 1);
            }
        });
    }

    openTileModal({
        title: `✨ ${AUGMENT_TIER_LABEL[tier]} 증강 선택`,
        desc: `${player.name}님, 아래 2가지 증강 중 하나를 선택하세요.\n(패시브 최대 ${MAX_PASSIVES}개 · 보유 카드 최대 ${MAX_HOLDS}개)`,
        augChoices: mappedChoices,
        actions
    });
}

function applyChosenAugment(player, aug, extraTurn) {
    if (aug.id === 'p_miracle') {
        miracleSelectedInGame = true;
    }

    if (aug.kind === 'instant') {
        executeInstantAugment(player, aug, extraTurn);
        return;
    }

    if (aug.kind === 'passive') {
        if (player.passives.length < MAX_PASSIVES) {
            player.passives.push(aug);
            renderSidePanels(gamePlayers);
            openTileModal({
                title: `🛡️ 패시브 장착: ${aug.name}`,
                desc: `${aug.desc}`,
                actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
            });
            return;
        }

        const replaceChoices = player.passives.map((existing, idx) => ({
            ...existing,
            onSelect: () => {
                closeTileModal();
                player.passives[idx] = aug;
                renderSidePanels(gamePlayers);
                openTileModal({
                    title: `🔄 패시브 교체 완료`,
                    desc: `[${existing.name}] 대신 [${aug.name}] 패시브를 장착했습니다!`,
                    actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
                });
            }
        }));

        openTileModal({
            title: `⚠️ 패시브 슬롯 가득 참 (${MAX_PASSIVES}/${MAX_PASSIVES})`,
            desc: `새 패시브 [${aug.name}]을(를) 장착하려면 교체할 기존 패시브를 선택하세요.`,
            augChoices: replaceChoices,
            actions: [
                {
                    label: '새 패시브 포기',
                    variant: 'secondary',
                    onClick: () => advanceTurn(extraTurn)
                }
            ]
        });
        return;
    }

    if (aug.kind === 'hold') {
        if (player.holds.length < MAX_HOLDS) {
            player.holds.push(aug);
            renderSidePanels(gamePlayers);
            openTileModal({
                title: `🃏 보유 카드 획득: ${aug.name}`,
                desc: `${aug.desc}\n(우측 보유 카드 목록에서 원할 때 사용할 수 있습니다.)`,
                actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
            });
            return;
        }

        const replaceChoices = player.holds.map((existing, idx) => ({
            ...existing,
            onSelect: () => {
                closeTileModal();
                player.holds[idx] = aug;
                renderSidePanels(gamePlayers);
                openTileModal({
                    title: `🔄 보유 카드 교체 완료`,
                    desc: `[${existing.name}] 대신 [${aug.name}] 카드를 보관했습니다!`,
                    actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
                });
            }
        }));

        openTileModal({
            title: `⚠️ 보유 카드 슬롯 가득 참 (${MAX_HOLDS}/${MAX_HOLDS})`,
            desc: `새 카드 [${aug.name}]을(를) 보관하려면 버릴 카드를 선택하세요.`,
            augChoices: replaceChoices,
            actions: [
                {
                    label: '새 카드 포기',
                    variant: 'secondary',
                    onClick: () => advanceTurn(extraTurn)
                }
            ]
        });
    }
}

function executeInstantAugment(player, aug, extraTurn) {
    const others = getAlivePlayers().filter((p) => p.id !== player.id);

    if (aug.id === 's_relief') {
        player.money += 60;
        playSfx('playSalary');
        renderSidePanels(gamePlayers);
        openTileModal({
            title: '💰 재난 지원금',
            desc: `${player.name}님이 즉시 60만 원을 획득했습니다!`,
            actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
        });
        return;
    }

    if (aug.id === 's_pickpocket') {
        let stolenTotal = 0;
        const notes = [];

        others.forEach((opp) => {
            if (opp.barrierCount > 0) {
                opp.barrierCount -= 1;
                playSfx('playShieldBlock');
                notes.push(`${opp.name}(결계 방어)`);
                return;
            }
            const amount = Math.min(20, opp.money);
            opp.money -= amount;
            stolenTotal += amount;
            const bankResult = evaluateBankruptcyOrMiracle(opp);
            if (bankResult.note) notes.push(bankResult.note.trim());
        });

        player.money += stolenTotal;
        playSfx('playCoinPay');
        renderSidePanels(gamePlayers);
        const extraNote = notes.length > 0 ? `\n${notes.join('\n')}` : '';
        openTileModal({
            title: '🕵️ 소매치기 성공!',
            desc: `상대 플레이어들에게서 총 ${stolenTotal}만 원을 훔쳐왔습니다!${extraNote}`,
            actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
        });
        return;
    }

    if (aug.id === 's_doraemon') {
        const doorIdx = activeBoardScene.tiles32.findIndex((t) => t.cornerKey === 'door');
        activeBoardScene.teleportPlayerToTile(player, doorIdx, {
            grantLapSalary: false,
            onComplete: () => {
                player.pendingDoor = true;
                renderSidePanels(gamePlayers);
                openTileModal({
                    title: '🚪 도라에몽!',
                    desc: `${player.name}님이 즉시 어디로든 문 칸으로 이동했습니다!\n다음 턴에 원하는 칸으로 바로 이동할 수 있습니다.`,
                    actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
                });
            }
        });
        return;
    }

    if (aug.id === 's_arrest') {
        if (others.length === 0) {
            advanceTurn(extraTurn);
            return;
        }
        openTileModal({
            title: '🚔 체포 대상 선택',
            desc: '감옥으로 보낼 상대 플레이어 1명을 선택하세요.',
            actions: others.map((target) => ({
                label: `${target.order}순서 (${target.name})`,
                variant: 'danger',
                onClick: () => {
                    checkTargetBlockedByDefense(target, player.name, '체포', () => {
                        sendPlayerToJail(target, `${player.name}님이 [체포] 증강을 사용했습니다!`, () => advanceTurn(extraTurn));
                    });
                }
            }))
        });
        return;
    }

    if (aug.id === 'g_roulette') {
        openTileModal({
            title: '🎡 룰렛 티켓 발동!',
            desc: `${player.name}님이 [룰렛 티켓]을 사용하여 즉시 카오스 룰렛을 1회 발동합니다!`,
            actions: [{
                label: '카오스 룰렛 결과 확인',
                variant: 'primary',
                onClick: () => triggerChaosRoulette(player, extraTurn)
            }]
        });
        return;
    }

    if (aug.id === 'g_summon') {
        const bestProp = getMostExpensiveOwnedProperty(player);
        if (!bestProp || others.length === 0) {
            openTileModal({
                title: '📣 강제 소환 불발',
                desc: '소유 중인 땅이나 소환할 상대가 없어 효과가 불발되었습니다.',
                actions: [{ label: '확인', variant: 'secondary', onClick: () => advanceTurn(extraTurn) }]
            });
            return;
        }
        openTileModal({
            title: `📣 강제 소환 (${bestProp.city})`,
            desc: `내 가장 비싼 땅 [${bestProp.city}]으로 강제 소환할 상대를 선택하세요.`,
            actions: others.map((target) => ({
                label: `${target.order}순서 (${target.name})`,
                variant: 'danger',
                onClick: () => {
                    checkTargetBlockedByDefense(target, player.name, '강제 소환', () => {
                        activeBoardScene.teleportPlayerToTile(target, bestProp.index, {
                            grantLapSalary: false,
                            onComplete: () => {
                                handleTileArrival(target, bestProp, false, () => advanceTurn(extraTurn));
                            }
                        });
                    });
                }
            }))
        });
        return;
    }

    if (aug.id === 'g_red_btn') {
        const oppProps = activeBoardScene.tiles32.filter((t) => {
            if (t.type !== 'property' || !t.ownerId || t.ownerId === player.id) return false;
            const owner = getPlayerById(t.ownerId);
            return owner && !owner.bankrupted;
        });
        if (oppProps.length === 0) {
            openTileModal({
                title: '🚨 레드 버튼 불발',
                desc: '상대방이 소유한 땅이 없어 레드 버튼이 불발되었습니다.',
                actions: [{ label: '확인', variant: 'secondary', onClick: () => advanceTurn(extraTurn) }]
            });
            return;
        }
        openTileModal({
            title: '🚨 레드 버튼 · 강제 매각할 땅 선택',
            desc: '초기화(강제 매각)할 상대방의 땅 1개를 선택하세요.',
            doorTiles: oppProps.map((t) => ({
                ...t,
                onSelect: (chosenTile) => {
                    closeTileModal();
                    const victim = getPlayerById(chosenTile.ownerId);
                    checkTargetBlockedByDefense(victim, player.name, '레드 버튼', () => {
                        chosenTile.ownerId = null;
                        chosenTile.ownerColorPhaser = null;
                        chosenTile.color = chosenTile.baseColor;
                        chosenTile.border = chosenTile.baseBorder;
                        chosenTile.festivalMult = 1;
                        activeBoardScene.rebuildPropertyVisuals();
                        openTileModal({
                            title: '💥 강제 매각 완료!',
                            desc: `${victim.name} 소유의 [${chosenTile.city}] 땅이 강제 매각되어 빈 땅이 되었습니다!`,
                            actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
                        });
                    });
                }
            }))
        });
        return;
    }

    if (aug.id === 'p_jail_relay') {
        if (others.length === 0) {
            advanceTurn(extraTurn);
            return;
        }
        openTileModal({
            title: '⛓️ 감옥 릴레이 시작 대상 선택',
            desc: `첫 번째로 감옥에 보낼 상대를 선택하세요.\n(탈출 시 다음 순서 상대가 이어서 수감되며 모든 상대가 1회씩 갇히면 종료됩니다.)`,
            actions: others.map((target) => ({
                label: `${target.order}순서 (${target.name})`,
                variant: 'danger',
                onClick: () => {
                    checkTargetBlockedByDefense(target, player.name, '감옥 릴레이', () => {
                        target.jailRelayLeft = others.length;
                        sendPlayerToJail(target, `${player.name}님이 [감옥 릴레이]를 발동했습니다!`, () => advanceTurn(extraTurn));
                    });
                }
            }))
        });
        return;
    }

    if (aug.id === 'p_transfer_magic') {
        const bestProp = getMostExpensiveOwnedProperty(player);
        if (!bestProp || others.length === 0) {
            openTileModal({
                title: '🌀 전이 마법 불발',
                desc: '소유 중인 땅이 없어 전이 마법이 불발되었습니다.',
                actions: [{ label: '확인', variant: 'secondary', onClick: () => advanceTurn(extraTurn) }]
            });
            return;
        }

        const affected = [];
        const blocked = [];
        others.forEach((opp) => {
            if (opp.barrierCount > 0) {
                opp.barrierCount -= 1;
                playSfx('playShieldBlock');
                blocked.push(opp.name);
            } else {
                affected.push(opp);
            }
        });

        if (affected.length === 0) {
            renderSidePanels(gamePlayers);
            openTileModal({
                title: '🛡️ 전이 마법 방어됨',
                desc: '모든 상대가 빛의 결계로 전이 마법을 막아냈습니다!',
                actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
            });
            return;
        }

        let movedDone = 0;
        affected.forEach((opp) => {
            activeBoardScene.teleportPlayerToTile(opp, bestProp.index, {
                grantLapSalary: false,
                onComplete: () => {
                    movedDone += 1;
                    if (movedDone === affected.length) {
                        const processNextVictim = (vIdx) => {
                            if (vIdx >= affected.length) {
                                advanceTurn(extraTurn);
                                return;
                            }
                            const victim = affected[vIdx];
                            if (victim.bankrupted) {
                                processNextVictim(vIdx + 1);
                                return;
                            }
                            handleTileArrival(victim, bestProp, false, () => processNextVictim(vIdx + 1));
                        };
                        processNextVictim(0);
                    }
                }
            });
        });
        return;
    }

    advanceTurn(extraTurn);
}

function useHoldAugment(holdIndex) {
    if (isBusy || isGameOver) return;
    const player = getCurrentTurnPlayer();
    const aug = player.holds[holdIndex];
    if (!aug) return;

    if (aug.id === 's_bail') {
        if (player.jailTurns <= 0) {
            openTileModal({
                title: '안내',
                desc: '[보석금]은 감옥에 갇혀 있을 때만 사용할 수 있습니다.',
                actions: [{ label: '확인', variant: 'secondary' }]
            });
            return;
        }
        player.holds.splice(holdIndex, 1);
        player.jailTurns = 0;
        playSfx('playShieldBlock');
        renderSidePanels(gamePlayers);
        isBusy = true;
        onPlayerReleasedFromJail(player, () => {
            isBusy = false;
            openTileModal({
                title: '🔓 보석금 사용 완료!',
                desc: `${player.name}님이 감옥에서 즉시 탈출했습니다! 이제 주사위를 굴려주세요.`,
                actions: [{ label: '확인', variant: 'primary' }]
            });
        });
        return;
    }

    if (aug.id === 'g_triple') {
        if (player.jailTurns > 0 || player.pendingDoor) {
            openTileModal({
                title: '안내',
                desc: '일반 주사위 굴림 차례에만 [트리플]을 사용할 수 있습니다.',
                actions: [{ label: '확인', variant: 'secondary' }]
            });
            return;
        }
        player.holds.splice(holdIndex, 1);
        player.nextRollTriple = true;
        playSfx('playAugmentSelect');
        renderSidePanels(gamePlayers);
        openTileModal({
            title: '🎲 트리플 준비 완료!',
            desc: '이번 턴 주사위를 굴릴 때 주사위 3개를 동시에 던집니다!',
            actions: [{ label: '확인', variant: 'primary' }]
        });
        return;
    }

    if (aug.id === 'g_double') {
        if (player.jailTurns > 0 || player.pendingDoor) {
            openTileModal({
                title: '안내',
                desc: '일반 주사위 굴림 차례에만 [확정 더블]을 사용할 수 있습니다.',
                actions: [{ label: '확인', variant: 'secondary' }]
            });
            return;
        }
        player.holds.splice(holdIndex, 1);
        player.nextRollDouble = true;
        playSfx('playAugmentSelect');
        renderSidePanels(gamePlayers);
        openTileModal({
            title: '✨ 확정 더블 준비 완료!',
            desc: '이번 턴 주사위가 확정으로 더블이 나옵니다!',
            actions: [{ label: '확인', variant: 'primary' }]
        });
        return;
    }

    if (aug.id === 'p_light_barrier') {
        player.holds.splice(holdIndex, 1);
        player.barrierCount += 2;
        playSfx('playShieldBlock');
        renderSidePanels(gamePlayers);
        openTileModal({
            title: '🌟 빛의 결계 소환!',
            desc: `${player.name}님에게 모든 불리한 효과를 2회 무효화하는 결계가 활성화되었습니다!`,
            actions: [{ label: '확인', variant: 'primary' }]
        });
        return;
    }

    if (aug.id === 'p_steal_land') {
        const oppProps = activeBoardScene.tiles32.filter((t) => {
            if (t.type !== 'property' || !t.ownerId || t.ownerId === player.id) return false;
            const owner = getPlayerById(t.ownerId);
            return owner && !owner.bankrupted;
        });
        if (oppProps.length === 0) {
            openTileModal({
                title: '안내',
                desc: '뺏어올 수 있는 상대방 땅이 없습니다.',
                actions: [{ label: '확인', variant: 'secondary' }]
            });
            return;
        }
        player.holds.splice(holdIndex, 1);
        playSfx('playAugmentSelect');
        renderSidePanels(gamePlayers);
        isBusy = true;
        openTileModal({
            title: '🏴‍☠️ 니땅내땅 · 빼앗을 땅 선택',
            desc: '비용 없이 내 소유로 만들 상대방의 땅 1개를 선택하세요.',
            doorTiles: oppProps.map((t) => ({
                ...t,
                onSelect: (chosenTile) => {
                    closeTileModal();
                    const victim = getPlayerById(chosenTile.ownerId);
                    checkTargetBlockedByDefense(victim, player.name, '니땅내땅', () => {
                        chosenTile.ownerId = player.id;
                        chosenTile.ownerColorPhaser = player.colorPhaser;
                        activeBoardScene.rebuildPropertyVisuals();
                        isBusy = false;
                        openTileModal({
                            title: '🎉 땅 강탈 성공!',
                            desc: `${victim.name}님의 [${chosenTile.city}] 땅이 ${player.name}님의 소유가 되었습니다!`,
                            actions: [{ label: '확인', variant: 'primary' }]
                        });
                    });
                }
            }))
        });
        return;
    }

    if (aug.id === 'p_miracle') {
        openTileModal({
            title: '🔥 구사일생 안내',
            desc: '[구사일생]은 보유 중일 때 자금이 0 이하로 떨어져 파산할 위기가 오면 자동으로 발동하여 부활 코인 1개와 함께 50만 원을 들고 출발 지점에서 부활합니다!',
            actions: [{ label: '확인', variant: 'primary' }]
        });
        return;
    }

    openTileModal({
        title: `🃏 ${aug.name}`,
        desc: `${aug.desc}\n(이 카드는 상대 땅에 도착했을 때 자동으로 선택지가 열립니다.)`,
        actions: [{ label: '확인', variant: 'primary' }]
    });
}

function triggerChaosRoulette(player, extraTurn) {
    const aliveList = getAlivePlayers();
    const events = [
        {
            name: '💰 혼돈의 배당금',
            run: () => {
                player.money += 120;
                playSfx('playSalary');
                return `${player.name}님이 룰렛 당첨으로 120만 원을 획득했습니다!`;
            }
        },
        {
            name: '🌪️ 전체 강제 이동',
            run: () => {
                const randIdx = Math.floor(Math.random() * 32);
                const t = activeBoardScene.tiles32[randIdx];
                activeBoardScene.teleportPlayerToTile(player, randIdx, { grantLapSalary: false });
                return `${player.name}님이 무작위 칸 [${t.city || t.label.replace('\n', ' ')}](으)로 날아갔습니다!`;
            }
        },
        {
            name: '💸 세금 징수',
            run: () => {
                const tax = Math.min(80, player.money);
                player.money -= tax;
                playSfx('playCoinPay');
                const bankResult = evaluateBankruptcyOrMiracle(player);
                return `${player.name}님이 카오스 세금 ${tax}만 원을 납부했습니다!${bankResult.note}`;
            }
        },
        {
            name: '🎁 전 플레이어 보너스',
            run: () => {
                aliveList.forEach((p) => { p.money += 50; });
                playSfx('playSalary');
                return `생존한 모든 플레이어가 혼돈의 지원금 50만 원씩 받았습니다!`;
            }
        }
    ];
    const picked = events[Math.floor(Math.random() * events.length)];
    const msg = picked.run();
    renderSidePanels(gamePlayers);
    openTileModal({
        title: `🎡 카오스 룰렛: ${picked.name}`,
        desc: msg,
        actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(extraTurn) }]
    });
}

function resolvePropertyPayment(player, owner, tile, finalToll, extraTurn, nextCallback = null) {
    const finishStep = () => {
        if (checkWinnerIfSingleSurvivor()) return;
        if (nextCallback) nextCallback();
        else advanceTurn(extraTurn);
    };

    const payAmount = Math.min(finalToll, Math.max(0, player.money));
    player.money -= finalToll;
    owner.money += payAmount;
    playSfx('playCoinPay');
    renderSidePanels(gamePlayers);

    const bankResult = evaluateBankruptcyOrMiracle(player);
    if (bankResult.status !== 'ok') {
        openTileModal({
            title: bankResult.status === 'revived' ? '🔥 기적의 부활!' : '💀 파산 탈락!',
            desc: `${player.name}님이 ${owner.name}님의 [${tile.city}] 통행료 ${finalToll.toLocaleString()}만 원을 감당하지 못했습니다.${bankResult.note}`,
            actions: [{ label: '확인', variant: 'primary', onClick: finishStep }]
        });
        return;
    }

    const takeoverIdx = player.holds.findIndex((h) => h.id === 'g_takeover');
    const takeoverCost = Math.round(tile.price * 0.5);

    if (takeoverIdx >= 0 && player.money >= takeoverCost) {
        openTileModal({
            title: `🏴 [${tile.city}] 인수 기회!`,
            desc: `통행료 ${finalToll.toLocaleString()}만 원을 지불했습니다.\n보유 카드 [이게 왜 니 땅이야]를 사용해 ${takeoverCost}만 원(구매가의 50%)으로 땅을 인수할까요?`,
            actions: [
                {
                    label: `인수하기 (${takeoverCost}만 원)`,
                    variant: 'primary',
                    onClick: () => {
                        player.holds.splice(takeoverIdx, 1);
                        player.money -= takeoverCost;
                        owner.money += takeoverCost;
                        tile.ownerId = player.id;
                        tile.ownerColorPhaser = player.colorPhaser;
                        activeBoardScene.rebuildPropertyVisuals();
                        renderSidePanels(gamePlayers);

                        const postBankResult = evaluateBankruptcyOrMiracle(player);
                        openTileModal({
                            title: '🤝 땅 인수 완료!',
                            desc: `${player.name}님이 [${tile.city}] 땅을 인수했습니다!${postBankResult.note}`,
                            actions: [{ label: '확인', variant: 'primary', onClick: finishStep }]
                        });
                    }
                },
                {
                    label: '인수 안 함',
                    variant: 'secondary',
                    onClick: finishStep
                }
            ]
        });
        return;
    }

    openTileModal({
        title: `💸 [${tile.city}] 통행료 지불`,
        desc: `${owner.name}님의 땅에 도착하여 통행료 ${finalToll.toLocaleString()}만 원을 지불했습니다.`,
        actions: [{ label: '확인', variant: 'primary', onClick: finishStep }]
    });
}

function handlePropertyArrival(player, tile, extraTurn, nextCallback = null) {
    const finishStep = () => {
        if (checkWinnerIfSingleSurvivor()) return;
        if (nextCallback) nextCallback();
        else advanceTurn(extraTurn);
    };

    const owner = tile.ownerId ? getPlayerById(tile.ownerId) : null;

    if (!owner || owner.bankrupted) {
        tile.ownerId = null;
        tile.ownerColorPhaser = null;
        const canBuy = player.money >= tile.price;
        openTileModal({
            title: `🏙️ ${tile.city} (${tile.landmark})`,
            desc: `주인 없는 땅입니다.\n구매 비용: ${tile.price}만 원 · 기본 통행료: ${calculatePropertyToll(tile, null)}만 원\n(현재 보유 자금: ${player.money.toLocaleString()}만 원)`,
            actions: [
                ...(canBuy ? [{
                    label: `구매하기 (${tile.price}만 원)`,
                    variant: 'primary',
                    onClick: () => {
                        player.money -= tile.price;
                        tile.ownerId = player.id;
                        tile.ownerColorPhaser = player.colorPhaser;
                        playSfx('playBuyLand');
                        activeBoardScene.rebuildPropertyVisuals();
                        renderSidePanels(gamePlayers);
                        const postBank = evaluateBankruptcyOrMiracle(player);
                        if (postBank.status !== 'ok') {
                            openTileModal({
                                title: postBank.status === 'revived' ? '🔥 기적의 부활!' : '💀 파산 탈락!',
                                desc: `${tile.city} 구매 직후 자금이 바닥났습니다.${postBank.note}`,
                                actions: [{ label: '확인', variant: 'primary', onClick: finishStep }]
                            });
                        } else {
                            finishStep();
                        }
                    }
                }] : []),
                {
                    label: canBuy ? '구매 안 함' : '자금 부족 (닫기)',
                    variant: 'secondary',
                    onClick: finishStep
                }
            ]
        });
        return;
    }

    if (owner.id === player.id) {
        if (hasPassive(player, 'g_festival')) {
            tile.festivalMult = (tile.festivalMult || 1) * 2;
            activeBoardScene.rebuildPropertyVisuals();
            playSfx('playAugmentSelect');
            openTileModal({
                title: `🎉 축제 발동! (${tile.city})`,
                desc: `내 땅 [${tile.city}]에 도착하여 통행료 배율이 2배(현재 축제 x${tile.festivalMult})로 증가했습니다!`,
                actions: [{ label: '확인', variant: 'primary', onClick: finishStep }]
            });
            return;
        }
        finishStep();
        return;
    }

    const { multiplier, reasons } = getPropertyMultiplierBreakdown(tile, owner);
    const totalToll = calculatePropertyToll(tile, owner);
    const reasonText = reasons.length > 0 ? `\n적용 배율: x${multiplier} (${reasons.join(' · ')})` : '';

    const shiftIdx = player.holds.findIndex((h) => h.id === 'p_toll_shift');
    const angelIdx = player.holds.findIndex((h) => h.id === 'g_angel');
    const halfIdx = player.holds.findIndex((h) => h.id === 's_toll_half');
    const otherVictims = getAlivePlayers().filter((p) => p.id !== player.id && p.id !== owner.id);

    const cardOptions = [];

    if (angelIdx >= 0) {
        cardOptions.push({
            label: '😇 천사 카드 (전액 면제)',
            variant: 'primary',
            onClick: () => {
                player.holds.splice(angelIdx, 1);
                renderSidePanels(gamePlayers);
                const devilIdx = owner.holds.findIndex((h) => h.id === 'g_devil');
                if (devilIdx >= 0) {
                    owner.holds.splice(devilIdx, 1);
                    playSfx('playJailAlarm');
                    renderSidePanels(gamePlayers);
                    openTileModal({
                        title: '😈 악마 카드 발동!',
                        desc: `${owner.name}님이 [악마 카드]를 발동해 ${player.name}님의 천사 카드를 무효화했습니다!\n통행료 ${totalToll.toLocaleString()}만 원을 그대로 지불합니다.`,
                        actions: [{
                            label: '통행료 지불',
                            variant: 'danger',
                            onClick: () => resolvePropertyPayment(player, owner, tile, totalToll, extraTurn, nextCallback)
                        }]
                    });
                } else {
                    playSfx('playShieldBlock');
                    openTileModal({
                        title: '😇 천사 카드 발동!',
                        desc: `${player.name}님이 통행료 ${totalToll.toLocaleString()}만 원을 전액 면제받았습니다!`,
                        actions: [{ label: '확인', variant: 'primary', onClick: finishStep }]
                    });
                }
            }
        });
    }

    if (halfIdx >= 0) {
        const halfToll = Math.round(totalToll * 0.5);
        cardOptions.push({
            label: `🏷️ 통행료 50% 할인 (${halfToll.toLocaleString()}만 원)`,
            variant: 'warning',
            onClick: () => {
                player.holds.splice(halfIdx, 1);
                renderSidePanels(gamePlayers);
                resolvePropertyPayment(player, owner, tile, halfToll, extraTurn, nextCallback);
            }
        });
    }

    if (shiftIdx >= 0 && otherVictims.length > 0) {
        cardOptions.push({
            label: '📨 통행료 전가권 사용',
            variant: 'warning',
            onClick: () => {
                player.holds.splice(shiftIdx, 1);
                renderSidePanels(gamePlayers);
                openTileModal({
                    title: '📨 통행료 전가 대상 선택',
                    desc: `${totalToll.toLocaleString()}만 원을 대신 지불할 상대를 선택하세요.`,
                    actions: otherVictims.map((victim) => ({
                        label: `${victim.order}순서 (${victim.name})`,
                        variant: 'danger',
                        onClick: () => {
                            checkTargetBlockedByDefense(victim, player.name, '통행료 전가권', () => {
                                const payAmt = Math.min(totalToll, Math.max(0, victim.money));
                                victim.money -= totalToll;
                                owner.money += payAmt;
                                playSfx('playCoinPay');
                                renderSidePanels(gamePlayers);
                                const victimBank = evaluateBankruptcyOrMiracle(victim);
                                openTileModal({
                                    title: '📨 통행료 전가 완료!',
                                    desc: `${victim.name}님이 대신 ${owner.name}님에게 ${totalToll.toLocaleString()}만 원을 지불했습니다!${victimBank.note}`,
                                    actions: [{ label: '확인', variant: 'primary', onClick: finishStep }]
                                });
                            });
                        }
                    }))
                });
            }
        });
    }

    if (cardOptions.length > 0) {
        openTileModal({
            title: `🚨 ${owner.name}님의 [${tile.city}] 도착!`,
            desc: `통행료: ${totalToll.toLocaleString()}만 원${reasonText}\n보유 중인 방어/할인 카드를 사용하시겠습니까?`,
            actions: [
                ...cardOptions,
                {
                    label: `그냥 지불 (${totalToll.toLocaleString()}만 원)`,
                    variant: 'danger',
                    onClick: () => resolvePropertyPayment(player, owner, tile, totalToll, extraTurn, nextCallback)
                }
            ]
        });
        return;
    }

    resolvePropertyPayment(player, owner, tile, totalToll, extraTurn, nextCallback);
}

function handleTileArrival(player, tile, extraTurn, nextCallback = null) {
    const finishStep = () => {
        if (checkWinnerIfSingleSurvivor()) return;
        if (nextCallback) nextCallback();
        else advanceTurn(extraTurn);
    };

    if (player.bankrupted) {
        finishStep();
        return;
    }

    const carpetOwnerId = redCarpetTiles.get(tile.index);
    if (carpetOwnerId && carpetOwnerId !== player.id) {
        const carpetOwner = getPlayerById(carpetOwnerId);
        if (carpetOwner && !carpetOwner.bankrupted) {
            if (player.barrierCount > 0) {
                player.barrierCount -= 1;
                playSfx('playShieldBlock');
                renderSidePanels(gamePlayers);
                openTileModal({
                    title: '🛡️ 빛의 결계로 카펫 강탈 방어!',
                    desc: `${carpetOwner.name}님의 V.I.P 카펫 위에서 멈췄지만 [빛의 결계]로 100만 원 강탈을 막아냈습니다!`,
                    actions: [{ label: '확인', variant: 'primary', onClick: () => continueMainTileArrival(player, tile, extraTurn, nextCallback) }]
                });
                return;
            }
            const stealAmt = Math.min(100, Math.max(0, player.money));
            player.money -= 100;
            carpetOwner.money += stealAmt;
            playSfx('playCoinPay');
            renderSidePanels(gamePlayers);
            const bankResult = evaluateBankruptcyOrMiracle(player);

            if (bankResult.status !== 'ok') {
                openTileModal({
                    title: bankResult.status === 'revived' ? '🔥 V.I.P 카펫 강탈 후 부활!' : '💀 V.I.P 카펫 강탈로 파산!',
                    desc: `${carpetOwner.name}님의 V.I.P 카펫 위에서 멈춰 100만 원을 빼앗겼습니다!${bankResult.note}`,
                    actions: [{ label: '확인', variant: 'primary', onClick: finishStep }]
                });
                return;
            }

            openTileModal({
                title: '🟥 V.I.P 카펫 강탈!',
                desc: `${carpetOwner.name}님의 V.I.P 카펫 위에서 멈춰 100만 원을 빼앗겼습니다!`,
                actions: [{
                    label: '확인',
                    variant: 'primary',
                    onClick: () => continueMainTileArrival(player, tile, extraTurn, nextCallback)
                }]
            });
            return;
        }
    }

    continueMainTileArrival(player, tile, extraTurn, nextCallback);
}

function continueMainTileArrival(player, tile, extraTurn, nextCallback = null) {
    const finishStep = () => {
        if (checkWinnerIfSingleSurvivor()) return;
        if (nextCallback) nextCallback();
        else advanceTurn(extraTurn);
    };

    if (tile.type === 'augment') {
        openAugmentSelectionModal(player, tile.tier, extraTurn, 2);
        return;
    }

    if (tile.type === 'property') {
        handlePropertyArrival(player, tile, extraTurn, nextCallback);
        return;
    }

    if (tile.type === 'corner') {
        if (tile.cornerKey === 'jail') {
            sendPlayerToJail(player, '감옥 칸에 도착했습니다!', finishStep);
            return;
        }
        if (tile.cornerKey === 'roulette') {
            triggerChaosRoulette(player, extraTurn);
            return;
        }
        if (tile.cornerKey === 'door') {
            player.pendingDoor = true;
            renderSidePanels(gamePlayers);
            openTileModal({
                title: '🚪 어디로든 문 도착!',
                desc: `${player.name}님이 어디로든 문에 도착했습니다!\n다음 턴에 주사위 대신 원하는 칸을 골라 이동합니다.`,
                actions: [{ label: '확인', variant: 'primary', onClick: finishStep }]
            });
            return;
        }
    }

    finishStep();
}

function openDoorDestinationModal(player) {
    const doorTiles = activeBoardScene.tiles32
        .filter((t) => t.index !== player.tileIndex)
        .map((t) => ({
            ...t,
            onSelect: (chosenTile) => {
                closeTileModal();
                player.pendingDoor = false;
                renderSidePanels(gamePlayers);
                activeBoardScene.teleportPlayerToTile(player, chosenTile.index, {
                    grantLapSalary: true,
                    onComplete: () => {
                        handleTileArrival(player, chosenTile, false);
                    }
                });
            }
        }));

    openTileModal({
        title: '🚪 어디로든 문 · 이동할 칸 선택',
        desc: `${player.name}님, 이동하고 싶은 보드 칸을 선택하세요.`,
        doorTiles
    });
}

function renderDiceTray(values, { rolling = false, isDouble = false } = {}) {
    const tray = document.getElementById('dice-tray');
    tray.innerHTML = values.map((v) => `
        <div class="die-box ${rolling ? 'rolling' : ''} ${isDouble ? 'double-hit' : ''}">${v}</div>
    `).join('');
}

function onRollDiceClick() {
    if (isBusy || isGameOver || !activeBoardScene) return;

    const player = getCurrentTurnPlayer();

    if (player.pendingDoor) {
        isBusy = true;
        updateTurnBanner();
        openDoorDestinationModal(player);
        return;
    }

    isBusy = true;
    updateTurnBanner();

    const useTriple = !!player.nextRollTriple;
    const useDouble = !!player.nextRollDouble;
    player.nextRollTriple = false;
    player.nextRollDouble = false;

    const diceCount = useTriple ? 3 : 2;
    let tick = 0;

    const rollInterval = setInterval(() => {
        tick++;
        const tempVals = Array.from({ length: diceCount }, () => Math.floor(Math.random() * 6) + 1);
        renderDiceTray(tempVals, { rolling: true });
        playSfx('playDiceTick');

        if (tick >= 9) {
            clearInterval(rollInterval);

            let diceVals = Array.from({ length: diceCount }, () => Math.floor(Math.random() * 6) + 1);
            if (useDouble) {
                const fixedNum = Math.floor(Math.random() * 6) + 1;
                diceVals = diceVals.map(() => fixedNum);
            }

            const totalSteps = diceVals.reduce((a, b) => a + b, 0);
            const isDouble = diceVals.length >= 2 && diceVals[0] === diceVals[1];
            const isTriple = diceVals.length === 3 && diceVals[0] === diceVals[1] && diceVals[1] === diceVals[2];

            renderDiceTray(diceVals, { rolling: false, isDouble: isDouble || isTriple });
            if (isDouble || isTriple) {
                playSfx('playDoubleHit');
            }

            if (player.jailTurns > 0) {
                if (isDouble || isTriple) {
                    player.jailTurns = 0;
                    renderSidePanels(gamePlayers);
                    onPlayerReleasedFromJail(player, () => {
                        openTileModal({
                            title: '🎉 더블 탈출 성공!',
                            desc: `주사위 [${diceVals.join(', ')}] 더블로 감옥에서 탈출하여 ${totalSteps}칸 이동합니다!`,
                            actions: [{
                                label: '이동하기',
                                variant: 'primary',
                                onClick: () => {
                                    activeBoardScene.animateMovePlayer(player, totalSteps, ({ pathVisited }) => {
                                        if (hasPassive(player, 'p_vip')) {
                                            redCarpetTiles.forEach((ownerId, k) => {
                                                if (ownerId === player.id) redCarpetTiles.delete(k);
                                            });
                                            pathVisited.forEach((tIdx) => redCarpetTiles.set(tIdx, player.id));
                                            activeBoardScene.rebuildRedCarpets();
                                        }
                                        const landedTile = activeBoardScene.tiles32[player.tileIndex];
                                        handleTileArrival(player, landedTile, false);
                                    });
                                }
                            }]
                        });
                    });
                } else {
                    player.jailTurns -= 1;
                    renderSidePanels(gamePlayers);
                    if (player.jailTurns <= 0) {
                        onPlayerReleasedFromJail(player, () => {
                            openTileModal({
                                title: '🔓 형기 만료 석방',
                                desc: `주사위 [${diceVals.join(', ')}] — 더블에 실패했지만 3턴이 지나 다음 턴부터 자유롭게 이동합니다.`,
                                actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(false) }]
                            });
                        });
                    } else {
                        openTileModal({
                            title: '⛓️ 감옥 탈출 실패',
                            desc: `주사위 [${diceVals.join(', ')}] — 더블이 나오지 않아 감옥에 남습니다. (남은 수감 ${player.jailTurns}턴)`,
                            actions: [{ label: '확인', variant: 'primary', onClick: () => advanceTurn(false) }]
                        });
                    }
                }
                return;
            }

            let bonusLogs = [];
            if (hasPassive(player, 's_lucky7') && totalSteps === 7) {
                player.money += 30;
                bonusLogs.push('🍀 럭키 세븐 발동! +30만 원');
            }
            if (hasPassive(player, 'g_gold_dice')) {
                if (isTriple) {
                    player.money += 333;
                    bonusLogs.push('👑 황금 주사위 트리플! +333만 원');
                } else if (isDouble) {
                    player.money += 22;
                    bonusLogs.push('✨ 황금 주사위 더블! +22만 원');
                }
            }
            if (bonusLogs.length > 0) {
                playSfx('playSalary');
                renderSidePanels(gamePlayers);
            }

            const extraTurn = isDouble || isTriple;
            updateTurnBanner(`${player.order}순서(${player.name}) 주사위 [${diceVals.join(', ')}] → ${totalSteps}칸 이동!${bonusLogs.length ? ' · ' + bonusLogs.join(' / ') : ''}`);

            activeBoardScene.animateMovePlayer(player, totalSteps, ({ pathVisited }) => {
                if (hasPassive(player, 'p_vip')) {
                    redCarpetTiles.forEach((ownerId, k) => {
                        if (ownerId === player.id) redCarpetTiles.delete(k);
                    });
                    pathVisited.forEach((tIdx) => redCarpetTiles.set(tIdx, player.id));
                    activeBoardScene.rebuildRedCarpets();
                }

                const landedTile = activeBoardScene.tiles32[player.tileIndex];
                handleTileArrival(player, landedTile, extraTurn);
            });
        }
    }, 65);
}

/* 사운드 설정 모달 로직 */
const settingsModalEl = document.getElementById('settings-modal');

function syncSettingsModalUI() {
    if (typeof soundFX === 'undefined' || !soundFX) return;
    const s = soundFX.settings;

    const bgmSlider = document.getElementById('setting-bgm-vol');
    const sfxSlider = document.getElementById('setting-sfx-vol');
    const bgmLabel = document.getElementById('setting-bgm-label');
    const sfxLabel = document.getElementById('setting-sfx-label');
    const muteBtn = document.getElementById('setting-mute-btn');

    if (bgmSlider) bgmSlider.value = Math.round(s.bgmVolume * 100);
    if (sfxSlider) sfxSlider.value = Math.round(s.sfxVolume * 100);
    if (bgmLabel) bgmLabel.innerText = `${Math.round(s.bgmVolume * 100)}%`;
    if (sfxLabel) sfxLabel.innerText = `${Math.round(s.sfxVolume * 100)}%`;
    if (muteBtn) {
        muteBtn.innerText = s.muted ? '🔇 전체 음소거 켜짐 (클릭하여 해제)' : '🔊 사운드 켜짐 (클릭하여 전체 음소거)';
        muteBtn.className = `modal-btn ${s.muted ? 'danger' : 'warning'}`;
    }
}

function openSettingsModal() {
    playSfx('playClick');
    syncSettingsModalUI();
    settingsModalEl.classList.add('open');
}

function closeSettingsModal() {
    playSfx('playClick');
    settingsModalEl.classList.remove('open');
}

function onBgmVolumeInput(val) {
    if (typeof soundFX !== 'undefined' && soundFX) {
        soundFX.setBgmVolume(Number(val) / 100);
        syncSettingsModalUI();
    }
}

function onSfxVolumeInput(val) {
    if (typeof soundFX !== 'undefined' && soundFX) {
        soundFX.setSfxVolume(Number(val) / 100);
        syncSettingsModalUI();
    }
}

function onToggleMuteClick() {
    if (typeof soundFX !== 'undefined' && soundFX) {
        soundFX.toggleMute();
        playSfx('playClick');
        syncSettingsModalUI();
    }
}

const stageEl = document.getElementById('board-center-stage');
const initialSide = Math.max(420, Math.min(stageEl.clientWidth || 720, stageEl.clientHeight || 720));

const config = {
    type: Phaser.AUTO,
    parent: 'phaser-game-container',
    width: initialSide,
    height: initialSide,
    backgroundColor: '#fceabb',
    scene: [BoardScene],
    scale: {
        mode: Phaser.Scale.NONE
    }
};

const game = new Phaser.Game(config);

window.addEventListener('resize', () => {
    const nextSide = Math.max(420, Math.min(stageEl.clientWidth, stageEl.clientHeight));
    if (Math.abs(game.scale.width - nextSide) > 4) {
        game.scale.resize(nextSide, nextSide);
        if (activeBoardScene) {
            activeBoardScene.scene.restart();
        }
    }
});