// ==============================================================================
// 🛡️ Firebase 보안·운영 고도화 모듈
// - 실시간 연결/저장 상태 배지
// - 회원 연락처(phone) 관리자 전용 비공개 경로(adminSecrets/memberContacts) 분리
// - 동시 수정 충돌 감지(lastUpdatedAt + sessionId)
// - 클라우드 자동 백업 히스토리(adminBackups) 및 원클릭 복구
// ==============================================================================

(function () {
    const CLIENT_SESSION_ID = 'sess_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
    const MAX_CLOUD_BACKUPS = 10;
    const AUTO_BACKUP_MIN_INTERVAL_MS = 5 * 60 * 1000; // 5분

    window.clientSessionId = CLIENT_SESSION_ID;
    window.lastLoadedDataVersion = 0;
    window.adminMemberContacts = {};
    window.lastAutoBackupAt = 0;
    window.isOnlineConnected = true;

    // 1. 실시간 연결 및 저장 상태 배지
    window.updateSyncStatusBadge = function (state, detail) {
        const badge = document.getElementById('sync-status-badge');
        if (!badge) return;
        const map = {
            synced: { text: '🟢 동기화됨', cls: 'bg-emerald-500/20 text-emerald-100 border-emerald-300/30' },
            saving: { text: '🟡 저장 중...', cls: 'bg-amber-400/25 text-amber-100 border-amber-300/40' },
            offline: { text: '🔴 오프라인', cls: 'bg-rose-500/30 text-rose-100 border-rose-300/40' },
            error: { text: '⚠️ 저장 오류', cls: 'bg-rose-600/40 text-white border-rose-300/50' }
        };
        const cfg = map[state] || map.synced;
        badge.innerText = cfg.text;
        badge.title = detail || cfg.text;
        badge.className = `shrink-0 whitespace-nowrap inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border backdrop-blur-sm transition ${cfg.cls}`;
    };

    window.initFirebaseConnectionMonitor = function () {
        if (typeof database === 'undefined' || !database) return;
        try {
            database.ref('.info/connected').on('value', (snap) => {
                const connected = snap.val() === true;
                window.isOnlineConnected = connected;
                window.updateSyncStatusBadge(
                    connected ? 'synced' : 'offline',
                    connected ? 'Firebase Realtime Database 연결됨' : '인터넷 연결이 끊어졌습니다. 연결 복구 시 자동 동기화됩니다.'
                );
            });
        } catch (e) {
            console.warn('연결 상태 모니터 초기화 실패:', e);
        }
    };

    // 2. 회원 연락처(phone) 비공개 경로 분리
    window.stripPublicMemberPhones = function (membersList) {
        if (!Array.isArray(membersList)) return [];
        return membersList.map((m) => {
            if (!m || typeof m !== 'object') return m;
            const copy = { ...m };
            if ('phone' in copy) delete copy.phone;
            return copy;
        });
    };

    window.extractMemberContactsMap = function (membersList) {
        const contacts = {};
        if (!Array.isArray(membersList)) return contacts;
        membersList.forEach((m) => {
            if (!m || m.id === undefined || m.id === null) return;
            const phone = typeof m.phone === 'string' ? m.phone.trim() : '';
            if (phone) contacts[String(m.id)] = phone;
        });
        return contacts;
    };

    window.mergeAdminContactsIntoMembers = function () {
        if (typeof members === 'undefined' || !Array.isArray(members)) return;
        const contacts = window.adminMemberContacts || {};
        if (typeof isAdmin !== 'undefined' && isAdmin) {
            members.forEach((m) => {
                if (!m || m.id === undefined || m.id === null) return;
                const c = contacts[String(m.id)];
                if (c !== undefined) m.phone = c;
                else if (typeof m.phone !== 'string') m.phone = '';
            });
        } else {
            members.forEach((m) => {
                if (m && 'phone' in m) delete m.phone;
            });
        }
    };

    window.syncAdminMemberContactsToCloud = async function (membersList) {
        if (typeof isAdmin === 'undefined' || !isAdmin || !auth || !auth.currentUser || !adminSecretsRef) return;
        const contacts = window.extractMemberContactsMap(membersList);
        window.adminMemberContacts = contacts;
        try {
            await adminSecretsRef.child('memberContacts').set(contacts);
        } catch (err) {
            console.warn('회원 연락처 비공개 저장 실패:', err);
        }
    };

    window.loadAndMergeAdminMemberContacts = async function () {
        if (typeof isAdmin === 'undefined' || !isAdmin || !auth || !auth.currentUser || !adminSecretsRef) return;
        try {
            const snap = await adminSecretsRef.child('memberContacts').once('value');
            const cloudContacts = snap.val() || {};
            const merged = { ...cloudContacts };

            // 기존 공개 pingpongData/members에 연락처가 남아 있으면 자동으로 비공개 경로로 마이그레이션
            let hadPublicPhones = false;
            if (typeof members !== 'undefined' && Array.isArray(members)) {
                members.forEach((m) => {
                    if (!m || m.id === undefined || m.id === null) return;
                    const pubPhone = typeof m.phone === 'string' ? m.phone.trim() : '';
                    if (pubPhone) {
                        hadPublicPhones = true;
                        if (!merged[String(m.id)]) merged[String(m.id)] = pubPhone;
                    }
                });
            }

            window.adminMemberContacts = merged;
            window.mergeAdminContactsIntoMembers();
            if (typeof renderAll === 'function') renderAll();

            if (hadPublicPhones) {
                await adminSecretsRef.child('memberContacts').set(merged);
                if (typeof saveDataToStorage === 'function') {
                    saveDataToStorage({ forceOverwrite: true, skipAutoBackup: true, reason: '연락처 비공개 분리 마이그레이션' });
                }
            }
        } catch (err) {
            console.warn('관리자 회원 연락처 로드 대기 중:', err);
        }
    };

    window.clearAdminMemberContactsMemory = function () {
        window.adminMemberContacts = {};
        if (typeof members !== 'undefined' && Array.isArray(members)) {
            members.forEach((m) => {
                if (m && 'phone' in m) delete m.phone;
            });
        }
    };

    // 3. 동시 수정 충돌 감지
    window.checkRemoteVersionConflict = async function () {
        if (typeof dbRef === 'undefined' || !dbRef || !window.lastLoadedDataVersion) return true;
        try {
            const [tsSnap, sessSnap] = await Promise.all([
                dbRef.child('lastUpdatedAt').once('value'),
                dbRef.child('lastUpdatedBySession').once('value')
            ]);
            const remoteTs = Number(tsSnap.val() || 0);
            const remoteSess = String(sessSnap.val() || '');
            if (remoteTs > window.lastLoadedDataVersion && remoteSess && remoteSess !== CLIENT_SESSION_ID) {
                const remoteTimeStr = new Date(remoteTs).toLocaleTimeString('ko-KR');
                return confirm(
                    `⚠️ 다른 기기에서 방금(${remoteTimeStr}) 데이터가 수정되었습니다.\n\n` +
                    `현재 화면의 내용으로 덮어쓰시겠습니까?\n` +
                    `(취소를 누르면 저장이 중단되며, 새로고침 후 최신 데이터를 확인할 수 있습니다.)`
                );
            }
            return true;
        } catch (err) {
            console.warn('버전 충돌 체크 건너뜀:', err);
            return true;
        }
    };

    // 4. 클라우드 자동 백업 히스토리 & 원클릭 복구
    function getBackupsRef() {
        return typeof database !== 'undefined' && database ? database.ref('adminBackups') : null;
    }

    function buildCurrentSnapshotPayload() {
        return {
            members: window.stripPublicMemberPhones(typeof members !== 'undefined' ? members : []),
            matchHistory: typeof matchHistory !== 'undefined' ? matchHistory : [],
            appConfig: typeof appConfig !== 'undefined' ? appConfig : {},
            scoreRules: typeof scoreRules !== 'undefined' ? scoreRules : {},
            nextMemberId: typeof nextMemberId !== 'undefined' ? nextMemberId : 1,
            nextMatchId: typeof nextMatchId !== 'undefined' ? nextMatchId : 1,
            tournamentState: typeof tournamentState !== 'undefined' ? tournamentState : {},
            multiLeagues: window.multiLeagues || []
        };
    }

    window.createCloudBackupSnapshot = async function (reason, dataObj, force) {
        if (typeof isAdmin === 'undefined' || !isAdmin || !auth || !auth.currentUser) return false;
        const backupsRef = getBackupsRef();
        if (!backupsRef) return false;

        const now = Date.now();
        if (!force && now - window.lastAutoBackupAt < AUTO_BACKUP_MIN_INTERVAL_MS) {
            return false;
        }

        try {
            const key = String(now);
            const payload = {
                createdAt: now,
                reason: reason || '자동 스냅샷',
                memberCount: Array.isArray(dataObj && dataObj.members) ? dataObj.members.length : 0,
                matchCount: Array.isArray(dataObj && dataObj.matchHistory) ? dataObj.matchHistory.length : 0,
                data: dataObj
            };
            await backupsRef.child(key).set(payload);
            window.lastAutoBackupAt = now;

            // 최근 MAX_CLOUD_BACKUPS개만 유지
            const listSnap = await backupsRef.orderByKey().once('value');
            const allKeys = [];
            listSnap.forEach((child) => { allKeys.push(child.key); });
            if (allKeys.length > MAX_CLOUD_BACKUPS) {
                const toDelete = allKeys.slice(0, allKeys.length - MAX_CLOUD_BACKUPS);
                await Promise.all(toDelete.map((k) => backupsRef.child(k).remove()));
            }
            if (typeof window.loadCloudBackupsList === 'function') {
                window.loadCloudBackupsList();
            }
            return true;
        } catch (err) {
            console.warn('클라우드 백업 저장 건너뜀:', err);
            return false;
        }
    };

    window.createManualCloudBackup = async function () {
        if (typeof isAdmin === 'undefined' || !isAdmin || !auth || !auth.currentUser) {
            alert('관리자 로그인 후 사용할 수 있는 기능입니다.');
            return;
        }
        const reason = prompt('백업 메모를 입력하세요 (선택):', '수동 스냅샷');
        if (reason === null) return;
        const ok = await window.createCloudBackupSnapshot(reason.trim() || '수동 스냅샷', buildCurrentSnapshotPayload(), true);
        if (ok) {
            alert('✅ 클라우드 스냅샷 백업이 저장되었습니다.');
        } else {
            alert('⚠️ 클라우드 백업 저장에 실패했습니다.\nFirebase 콘솔에 adminBackups 보안 규칙이 게시되었는지 확인해 주세요.');
        }
    };

    window.loadCloudBackupsList = async function () {
        const container = document.getElementById('cloud-backup-list');
        if (!container) return;
        if (typeof isAdmin === 'undefined' || !isAdmin || !auth || !auth.currentUser) {
            container.innerHTML = '<p class="text-xs text-slate-400 text-center py-3">관리자 로그인 후 백업 목록을 확인할 수 있습니다.</p>';
            return;
        }
        const backupsRef = getBackupsRef();
        if (!backupsRef) return;

        try {
            const snap = await backupsRef.orderByKey().limitToLast(MAX_CLOUD_BACKUPS).once('value');
            const items = [];
            snap.forEach((child) => {
                const v = child.val() || {};
                items.push({
                    key: child.key,
                    createdAt: v.createdAt || Number(child.key) || 0,
                    reason: v.reason || '자동 스냅샷',
                    memberCount: v.memberCount || 0,
                    matchCount: v.matchCount || 0
                });
            });
            items.reverse();

            if (items.length === 0) {
                container.innerHTML = '<p class="text-xs text-slate-400 text-center py-3">저장된 클라우드 스냅샷이 아직 없습니다.</p>';
                return;
            }

            const esc = typeof escapeHTML === 'function' ? escapeHTML : (s) => String(s || '');
            container.innerHTML = items.map((it) => {
                const dt = it.createdAt ? new Date(it.createdAt).toLocaleString('ko-KR', {
                    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
                }) : '-';
                return `
                    <div class="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs">
                        <div class="min-w-0 flex-1">
                            <div class="font-extrabold text-slate-700 truncate">${esc(it.reason)}</div>
                            <div class="text-[11px] text-slate-400 mt-0.5">${dt} · 회원 ${it.memberCount}명 · 경기 ${it.matchCount}건</div>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            <button type="button" onclick="restoreCloudBackup('${esc(it.key)}')"
                                class="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold text-[11px] btn-press">복구</button>
                            <button type="button" onclick="deleteCloudBackup('${esc(it.key)}')"
                                class="px-2.5 py-1.5 bg-slate-200 hover:bg-rose-100 hover:text-rose-600 text-slate-600 rounded-lg font-bold text-[11px] btn-press">삭제</button>
                        </div>
                    </div>
                `;
            }).join('');
        } catch (err) {
            container.innerHTML = '<p class="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-xl p-3">클라우드 백업을 불러올 수 없습니다. Firebase 콘솔에 <code>adminBackups</code> 규칙을 게시해 주세요.</p>';
        }
    };

    window.restoreCloudBackup = async function (backupKey) {
        if (typeof isAdmin === 'undefined' || !isAdmin || !auth || !auth.currentUser) {
            alert('관리자 로그인 후 사용할 수 있습니다.');
            return;
        }
        const backupsRef = getBackupsRef();
        if (!backupsRef) return;
        if (!confirm('선택한 시점의 데이터로 복구하시겠습니까?\n(현재 상태는 복구 직전 자동 백업으로 안전하게 보관됩니다.)')) return;

        try {
            const snap = await backupsRef.child(backupKey).once('value');
            const entry = snap.val();
            if (!entry || !entry.data) {
                alert('백업 데이터를 찾을 수 없습니다.');
                return;
            }
            // 복구 직전 현재 상태 안전 백업
            await window.createCloudBackupSnapshot('복구 직전 자동 백업', buildCurrentSnapshotPayload(), true);

            if (typeof applyParsedData === 'function') applyParsedData(entry.data);
            window.mergeAdminContactsIntoMembers();
            if (typeof saveDataToStorage === 'function') {
                await saveDataToStorage({ forceOverwrite: true, skipAutoBackup: true });
            }
            alert('✅ 선택한 시점으로 복구가 완료되었습니다!');
        } catch (err) {
            console.error('클라우드 백업 복구 실패:', err);
            alert('⚠️ 복구 중 오류가 발생했습니다.');
        }
    };

    window.deleteCloudBackup = async function (backupKey) {
        if (typeof isAdmin === 'undefined' || !isAdmin || !auth || !auth.currentUser) return;
        const backupsRef = getBackupsRef();
        if (!backupsRef) return;
        if (!confirm('이 클라우드 백업을 삭제하시겠습니까?')) return;
        try {
            await backupsRef.child(backupKey).remove();
            window.loadCloudBackupsList();
        } catch (err) {
            alert('삭제 중 오류가 발생했습니다.');
        }
    };
})();
