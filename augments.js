const STARTING_MONEY = 2000;
const BASE_SALARY = 100;
const MAX_PASSIVES = 2;
const MAX_HOLDS = 4;

function getStartingMoneyByCount(playerCount) {
    if (playerCount === 2) return 1000;
    if (playerCount === 3) return 1500;
    if (playerCount === 4) return 2000;
    return STARTING_MONEY;
}

const PLAYER_COLORS = [
    { hex: '#e74c3c', phaser: 0xe74c3c, name: '빨강' },
    { hex: '#3498db', phaser: 0x3498db, name: '파랑' },
    { hex: '#2ecc71', phaser: 0x2ecc71, name: '초록' },
    { hex: '#9b59b6', phaser: 0x9b59b6, name: '보라' }
];

const AUGMENT_TIER_LABEL = {
    silver: '실버',
    gold: '골드',
    prism: '프리즘'
};

const AUGMENT_KIND_LABEL = {
    instant: '즉시 사용',
    passive: '패시브',
    hold: '보유'
};

const AUGMENT_POOL = {
    silver: [
        { id: 's_bail', tier: 'silver', kind: 'hold', name: '보석금', desc: '감옥에 갇혀 있을 때 사용하여 즉시 탈출하고 주사위를 한 번 더 굴립니다.' },
        { id: 's_toll_half', tier: 'silver', kind: 'hold', name: '통행료 할인', desc: '상대 땅 도착 시 이번 통행료의 50%만 지불합니다.' },
        { id: 's_shield', tier: 'silver', kind: 'hold', name: '방어막', desc: '상대방의 즉시 사용 또는 보유 증강 공격의 대상이 되었을 때 무효화합니다.' },
        { id: 's_reroll', tier: 'silver', kind: 'hold', name: '증강 리롤', desc: '증강 선택 시 최대 2회까지 선택지를 새로고침할 수 있습니다.' },
        { id: 's_worker', tier: 'silver', kind: 'passive', name: '성실한 직장인', desc: '월급이 100만 원에서 120만 원으로 인상됩니다.' },
        { id: 's_lucky7', tier: 'silver', kind: 'passive', name: '럭키 세븐', desc: '주사위 합이 7이 나올 때마다 30만 원을 획득합니다.' },
        { id: 's_relief', tier: 'silver', kind: 'instant', name: '재난 지원금', desc: '즉시 60만 원을 획득합니다.' },
        { id: 's_pickpocket', tier: 'silver', kind: 'instant', name: '소매치기', desc: '모든 상대 플레이어에게서 20만 원씩 훔쳐옵니다.' },
        { id: 's_doraemon', tier: 'silver', kind: 'instant', name: '도라에몽!', desc: '즉시 어디로든 문 칸으로 이동합니다.' },
        { id: 's_arrest', tier: 'silver', kind: 'instant', name: '체포', desc: '원하는 상대 1명을 즉시 감옥으로 보냅니다.' }
    ],
    gold: [
        { id: 'g_roulette', tier: 'gold', kind: 'instant', name: '룰렛 티켓', desc: '즉시 카오스 룰렛을 1회 발동합니다.' },
        { id: 'g_summon', tier: 'gold', kind: 'instant', name: '강제 소환', desc: '원하는 상대 1명을 내 소유 가장 비싼 땅으로 강제 소환합니다.' },
        { id: 'g_red_btn', tier: 'gold', kind: 'instant', name: '레드 버튼', desc: '원하는 상대 땅 하나를 강제로 매각(초기화)합니다.' },
        { id: 'g_gold_dice', tier: 'gold', kind: 'passive', name: '황금 주사위', desc: '더블 시 +22만 원, 트리플(주사위 3개 같은 눈) 시 +333만 원을 획득합니다.' },
        { id: 'g_promotion', tier: 'gold', kind: 'passive', name: '진급', desc: '월급이 150만 원으로 인상됩니다.' },
        { id: 'g_festival', tier: 'gold', kind: 'passive', name: '축제', desc: '내가 소유 중인 땅에 본인이 도착할 때마다 그 땅의 통행료가 2배가 됩니다. (중첩 가능)' },
        { id: 'g_angel', tier: 'gold', kind: 'hold', name: '천사 카드', desc: '상대방 땅에 도착 시 통행료를 전액 면제받습니다.' },
        { id: 'g_devil', tier: 'gold', kind: 'hold', name: '악마 카드', desc: '상대의 천사 카드 효과를 무효화합니다.' },
        { id: 'g_triple', tier: 'gold', kind: 'hold', name: '트리플', desc: '이번 턴에 주사위를 3개 던집니다.' },
        { id: 'g_takeover', tier: 'gold', kind: 'hold', name: '이게 왜 니 땅이야', desc: '상대방 땅에 도착 시 통행료 지불 후 땅 구매가의 50% 비용으로 인수합니다.' },
        { id: 'g_double', tier: 'gold', kind: 'hold', name: '확정 더블', desc: '이번 턴 주사위가 확정으로 더블이 나옵니다.' }
    ],
    prism: [
        { id: 'p_jail_relay', tier: 'prism', kind: 'instant', name: '감옥 릴레이', desc: '원하는 상대 1명을 감옥으로 보냅니다. 탈출 시 다음 순서 플레이어가 감옥에 갇히며 모든 상대가 1회씩 갇히면 종료됩니다.' },
        { id: 'p_transfer_magic', tier: 'prism', kind: 'instant', name: '전이 마법', desc: '즉시 모든 상대 플레이어를 내 소유 가장 비싼 땅으로 강제 소환합니다.' },
        { id: 'p_chaos_king', tier: 'prism', kind: 'passive', name: '혼돈의 부동산왕', desc: '내 모든 땅의 통행료가 2배 증가합니다.' },
        { id: 'p_vip', tier: 'prism', kind: 'passive', name: 'V.I.P', desc: '이번 턴 내가 이동한 동선에 내 색상의 카펫을 깔아, 그 위에서 멈추는 상대에게서 100만 원을 강탈합니다.' },
        { id: 'p_line_mono', tier: 'prism', kind: 'passive', name: '라인 독점', desc: '보유 중인 같은 라인(상,하,좌,우)의 땅 개수(n)만큼 그 라인 모든 땅의 통행료가 x(n)배가 됩니다.' },
        { id: 'p_steal_land', tier: 'prism', kind: 'hold', name: '니땅내땅', desc: '상대가 소유 중인 땅 1개를 비용 없이 빼앗아 내 소유로 만듭니다.' },
        { id: 'p_light_barrier', tier: 'prism', kind: 'hold', name: '빛의 결계', desc: '사용 시 내가 받는 모든 불리한 효과를 2회 무효화하는 결계를 소환합니다.' },
        { id: 'p_toll_shift', tier: 'prism', kind: 'hold', name: '통행료 전가권', desc: '상대 땅 도착 시 원하는 상대 1명을 지목해 대신 통행료를 지불하게 합니다.' },
        { id: 'p_miracle', tier: 'prism', kind: 'hold', name: '구사일생', weight: 0.025, desc: '파산(보유 자금 0 이하) 시 부활 코인 1개를 소모해 50만 원을 가지고 출발 지점에서 부활합니다.' }
    ]
};