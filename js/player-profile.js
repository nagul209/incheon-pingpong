// ==============================================================================
// 📊 회원 개인 전적·출석률·누적점수 추이 대시보드 모달 (js/player-profile.js)
// ==============================================================================

(function () {
    const AWARD_META = [
        { key: 'lg1', label: '개인전 1위', medal: '🥇' },
        { key: 'lg2', label: '개인전 2위', medal: '🥈' },
        { key: 'lg3', label: '개인전 3위', medal: '🥉' },
        { key: 'tm1', label: '단체전 1위', medal: '🥇' },
        { key: 'tm2', label: '단체전 2위', medal: '🥈' },
        { key: 'tm3', label: '단체전 3위', medal: '🥉' },
        { key: 'tn1', label: '기본토너 1위', medal: '🥇' },
        { key: 'tn2', label: '기본토너 2위', medal: '🥈' },
        { key: 'tn3', label: '기본토너 3위', medal: '🥉' },
        { key: 'utn1', label: '상위토너 1위', medal: '🥇' },
        { key: 'utn2', label: '상위토너 2위', medal: '🥈' },
        { key: 'utn3', label: '상위토너 3위', medal: '🥉' },
        { key: 'ltn1', label: '하위토너 1위', medal: '🥇' },
        { key: 'ltn2', label: '하위토너 2위', medal: '🥈' },
        { key: 'ltn3', label: '하위토너 3위', medal: '🥉' },
        { key: 'db1', label: '복식 1위', medal: '🥇' },
        { key: 'db2', label: '복식 2위', medal: '🥈' },
        { key: 'db3', label: '복식 3위', medal: '🥉' },
        { key: 'ev1', label: '이벤트 우승', medal: '🏆' }
    ];

    function buildScoreChartSvg(points) {
        if (!points || points.length === 0) {
            return '<div class="text-xs text-slate-400 text-center py-6">아직 기록된 경기 이력이 없습니다.</div>';
        }
        const W = 320;
        const H = 110;
        const padX = 18;
        const padY = 16;
        const maxVal = Math.max(...points.map((p) => p.cumScore), 1);
        const minVal = 0;

        const coords = points.map((p, idx) => {
            const x = points.length === 1
                ? W / 2
                : padX + (idx / (points.length - 1)) * (W - padX * 2);
            const y = H - padY - ((p.cumScore - minVal) / (maxVal - minVal || 1)) * (H - padY * 2);
            return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), ...p };
        });

        const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x},${c.y}`).join(' ');
        const areaPath = `${linePath} L${coords[coords.length - 1].x},${H - padY} L${coords[0].x},${H - padY} Z`;
        const dots = coords.map((c) =>
            `<circle cx="${c.x}" cy="${c.y}" r="3.5" fill="#4f46e5" stroke="#ffffff" stroke-width="1.5"><title>${c.date}: 누적 ${c.cumScore.toFixed(1)}점 (+${c.gained.toFixed(1)})</title></circle>`
        ).join('');

        const firstDate = points[0].date.slice(5);
        const lastDate = points[points.length - 1].date.slice(5);

        return `
            <svg viewBox="0 0 ${W} ${H}" class="w-full h-28 overflow-visible">
                <defs>
                    <linearGradient id="ppScoreArea" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="#6366f1" stop-opacity="0.28"/>
                        <stop offset="100%" stop-color="#6366f1" stop-opacity="0.02"/>
                    </linearGradient>
                </defs>
                <line x1="${padX}" y1="${H - padY}" x2="${W - padX}" y2="${H - padY}" stroke="#e2e8f0" stroke-width="1"/>
                <path d="${areaPath}" fill="url(#ppScoreArea)"/>
                <path d="${linePath}" fill="none" stroke="#4f46e5" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
                ${dots}
                <text x="${padX}" y="${H - 2}" font-size="9" fill="#94a3b8">${firstDate}</text>
                <text x="${W - padX}" y="${H - 2}" font-size="9" fill="#94a3b8" text-anchor="end">${lastDate}</text>
                <text x="${W - padX}" y="${padY - 4}" font-size="9" font-weight="bold" fill="#4f46e5" text-anchor="end">최고 ${maxVal.toFixed(1)}점</text>
            </svg>
        `;
    }

    window.openPlayerProfile = function (memberName) {
        if (!memberName) return;
        const modal = document.getElementById('player-profile-modal');
        const body = document.getElementById('player-profile-body');
        if (!modal || !body) return;

        const esc = typeof escapeHTML === 'function' ? escapeHTML : (s) => String(s || '');
        const list = typeof members !== 'undefined' && Array.isArray(members) ? members : [];
        const history = typeof matchHistory !== 'undefined' && Array.isArray(matchHistory) ? matchHistory : [];
        const rules = typeof scoreRules !== 'undefined' ? scoreRules : {};

        const mem = list.find((m) => m && m.name === memberName) || { name: memberName, handicap: '-', affiliation: '', dept: '', score: 0 };

        // 날짜 오름차순으로 정렬해 누적 점수 추이 계산
        const sortedHistory = [...history].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
        let attendCount = 0;
        let goldCount = 0;
        let silverCount = 0;
        let bronzeCount = 0;
        let cumScore = 0;
        const points = [];
        const timeline = [];

        sortedHistory.forEach((match) => {
            const attended = Array.isArray(match.attend) && match.attend.includes(memberName);
            const isLazy = Array.isArray(match.lazy) && match.lazy.includes(memberName);
            const awards = [];
            let gained = 0;

            if (attended) {
                attendCount++;
                gained += Number(rules.attend || 0);
                if (!isLazy) gained += Number(rules.sincerity || 0);
            }

            AWARD_META.forEach((aw) => {
                if (Array.isArray(match[aw.key]) && match[aw.key].includes(memberName)) {
                    awards.push(aw);
                    gained += Number(rules[aw.key] || 0);
                    if (aw.key.endsWith('1')) goldCount++;
                    else if (aw.key.endsWith('2')) silverCount++;
                    else if (aw.key.endsWith('3')) bronzeCount++;
                }
            });

            if (attended || awards.length > 0) {
                cumScore += gained;
                points.push({ date: match.date || '-', gained, cumScore });
                timeline.push({
                    date: match.date || '-',
                    type: match.type || '정기리그',
                    gained,
                    awards,
                    isLazy
                });
            }
        });

        const totalMatches = sortedHistory.length;
        const attendRate = totalMatches > 0 ? Math.round((attendCount / totalMatches) * 100) : 0;
        const totalScore = typeof mem.score === 'number' ? mem.score : cumScore;
        const rankText = mem.currentRank ? `${mem.currentRank}위` : '-';

        const recentHtml = timeline.length === 0
            ? '<p class="text-xs text-slate-400 text-center py-4">참여한 경기 기록이 없습니다.</p>'
            : timeline.slice().reverse().slice(0, 12).map((item) => {
                const badges = item.awards.map((a) =>
                    `<span class="inline-flex items-center gap-0.5 text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 px-1.5 py-0.5 rounded-md">${a.medal} ${esc(a.label)}</span>`
                ).join(' ');
                return `
                    <div class="flex items-start justify-between gap-2 py-2 border-b border-slate-100 last:border-0 text-xs">
                        <div class="min-w-0">
                            <div class="font-bold text-slate-700">${esc(item.date)} <span class="text-slate-400 font-medium">(${esc(item.type)})</span></div>
                            ${badges ? `<div class="flex flex-wrap gap-1 mt-1">${badges}</div>` : ''}
                        </div>
                        <span class="shrink-0 font-extrabold text-indigo-600">+${item.gained.toFixed(1)}점</span>
                    </div>
                `;
            }).join('');

        body.innerHTML = `
            <div class="bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-2xl p-4 shadow-md mb-4">
                <div class="flex items-center justify-between gap-2">
                    <div>
                        <div class="flex items-center gap-2">
                            <h4 class="text-xl font-black">${esc(mem.name)}</h4>
                            <span class="text-xs bg-white/20 px-2 py-0.5 rounded-full font-bold">${esc(mem.handicap)}부</span>
                        </div>
                        <p class="text-xs text-white/80 mt-1">${esc(mem.affiliation || '')} ${mem.dept ? '· ' + esc(mem.dept) : ''}</p>
                    </div>
                    <div class="text-right">
                        <div class="text-[11px] text-white/75 font-bold">현재 순위</div>
                        <div class="text-2xl font-black">${rankText}</div>
                    </div>
                </div>
                <div class="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-white/15 text-center">
                    <div class="bg-white/10 rounded-xl py-2">
                        <div class="text-[10px] text-white/75">누적 점수</div>
                        <div class="text-sm font-black mt-0.5">${totalScore.toFixed(1)}점</div>
                    </div>
                    <div class="bg-white/10 rounded-xl py-2">
                        <div class="text-[10px] text-white/75">출석률</div>
                        <div class="text-sm font-black mt-0.5">${attendRate}% <span class="text-[10px] font-medium">(${attendCount}/${totalMatches})</span></div>
                    </div>
                    <div class="bg-white/10 rounded-xl py-2">
                        <div class="text-[10px] text-white/75">입상 기록</div>
                        <div class="text-xs font-extrabold mt-0.5">🥇${goldCount} 🥈${silverCount} 🥉${bronzeCount}</div>
                    </div>
                </div>
            </div>

            <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 mb-4">
                <div class="text-xs font-extrabold text-slate-700 mb-2">📈 누적 점수 추이</div>
                ${buildScoreChartSvg(points)}
            </div>

            <div class="bg-white border border-slate-200 rounded-2xl p-3.5">
                <div class="text-xs font-extrabold text-slate-700 mb-2">🗓️ 최근 참여 경기 (최대 12건)</div>
                <div class="max-h-52 overflow-y-auto pr-1">${recentHtml}</div>
            </div>
        `;

        modal.classList.remove('hidden');
    };

    window.closePlayerProfile = function () {
        const modal = document.getElementById('player-profile-modal');
        if (modal) modal.classList.add('hidden');
    };
})();
