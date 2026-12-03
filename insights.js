(function () {
  function getData() {
    return Array.isArray(window.GUIDELINE_DATA) ? window.GUIDELINE_DATA : [];
  }

  const categoryTheme = {
    "アウトプット力": { color: "#6b9b7a", soft: "#eef4ef" },
    "考える力": { color: "#4a8f9c", soft: "#e8f2f4" },
    "統治力": { color: "#7a8f6b", soft: "#f0f3ec" },
    "共感力": { color: "#6b8f9b", soft: "#ecf2f4" },
    "先導力": { color: "#d4846a", soft: "#faf0ec" },
    "快力": { color: "#9b7a6b", soft: "#f4efec" }
  };

  const grades = [
    { name: "育成選手", phase: "知る" },
    { name: "ファーム", phase: "試す" },
    { name: "スタメン", phase: "成果化する" },
    { name: "キャプテン", phase: "他者を巻き込む" },
    { name: "選手権監督", phase: "勝ち方を描く" },
    { name: "監督", phase: "組織を文化にする" },
    { name: "名球会", phase: "社会へ波及する" }
  ];

  const ENV = window.APP_ENV || {};
  const STORAGE_KEY = ENV.storageKey || "rhr-guideline-dev-assessment";
  const STORAGE_KEY_PROD = "rhr-guideline-self-assessment";
  const USER_NAME_KEY = ENV.userNameKey || "rhr-guideline-dev-user-name";
  const MY_GRADE_KEY = ENV.myGradeKey || "rhr-guideline-dev-my-grade";
  const MINUTES_KEY = ENV.minutesKey || "rhr-guideline-dev-mtg-minutes";

  function itemKey(d) {
    return `${d.category}::${d.item}`;
  }

  function loadAssessments() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(STORAGE_KEY_PROD) || "{}";
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  function formatScore(v) {
    const n = Number(v || 0);
    if (!n) return "—";
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  }

  /** 点数が入っている上司の人数（未入力は数えない） */
  function getManagerRatedCount(saved) {
    const supervisors = Array.isArray(saved?.supervisors) ? saved.supervisors : [];
    return supervisors.filter(s => Number(s.rating || 0) > 0).length;
  }

  /** ルーム内で使われている上司の人数（名前・点数・コメントのいずれかがある枠の最大数） */
  function getSupervisorSlotCount(assessments) {
    let max = 0;
    Object.values(assessments || {}).forEach(saved => {
      const sups = Array.isArray(saved?.supervisors) ? saved.supervisors : [];
      let n = 0;
      sups.forEach((s, i) => {
        if (String(s?.name || "").trim() || Number(s?.rating || 0) > 0 || String(s?.comment || "").trim()) n = i + 1;
      });
      max = Math.max(max, n);
    });
    return max;
  }

  function getManagerRating(saved) {
    const supervisors = Array.isArray(saved?.supervisors) ? saved.supervisors : [];
    const rated = supervisors.map(s => Number(s.rating || 0)).filter(r => r > 0);
    if (!rated.length) return 0;
    return rated.reduce((a, b) => a + b, 0) / rated.length;
  }

  const RANK_LEVEL = { L: 1, M: 2, H: 3 };

  function normalizeRank(rank) {
    const r = String(rank || "").trim().toUpperCase();
    return r === "L" || r === "M" || r === "H" ? r : "L";
  }

  /** 上司評価点 → スケール上のゾーン（降格 / L / M / H / 昇格） */
  function scoreToScaleZone(score) {
    if (score <= 3.0) {
      return { segment: 0, targetRank: null, isDemotion: true, isTierPromo: false };
    }
    if (score < 3.4) {
      return { segment: 1, targetRank: "L", isDemotion: false, isTierPromo: false };
    }
    if (score < 3.7) {
      return { segment: 2, targetRank: "M", isDemotion: false, isTierPromo: false };
    }
    if (score < 4.0) {
      return { segment: 3, targetRank: "H", isDemotion: false, isTierPromo: false };
    }
    return { segment: 4, targetRank: null, isDemotion: false, isTierPromo: true };
  }

  /** 査定MTG前のランクと点数から、昇級・降級・ステイ・昇格を判定 */
  function getRankAwareJudgment(score, currentRank) {
    const zone = scoreToScaleZone(score);
    const cur = normalizeRank(currentRank);

    if (zone.isDemotion) {
      return { label: "降格", segment: zone.segment, here: "here（降格）" };
    }
    if (zone.isTierPromo) {
      return { label: "昇格", segment: zone.segment, here: "here（昇格！）" };
    }

    const curLv = RANK_LEVEL[cur];
    const tgtLv = RANK_LEVEL[zone.targetRank];
    let label;
    if (tgtLv > curLv) label = "昇級";
    else if (tgtLv < curLv) label = "降級";
    else label = "ステイ";

    return { label, segment: zone.segment, here: `here（${label}）` };
  }

  function getIkuseiTier(score) {
    if (score < 3.5) return { label: "ステイ", segment: 0, here: "here（ステイ）" };
    return { label: "昇格", segment: 1, here: "here（昇級！）" };
  }

  function markerLeftPercent(segment, totalSegments) {
    const unit = 100 / totalSegments;
    return unit * segment + unit / 2;
  }

  function collectRatings(assessments) {
    const rows = [];
    const byMiddle = new Map();

    getData().forEach(d => {
      const mk = `${d.category}::${d.middle}`;
      if (!byMiddle.has(mk)) {
        byMiddle.set(mk, {
          category: d.category,
          middle: d.middle,
          selfSum: 0,
          selfCount: 0,
          mgrSum: 0,
          mgrCount: 0,
          mgrPartialCount: 0
        });
      }
    });

    // 上司が2人以上いるルームで、1人分しか点数がない項目は「2人の平均」ではないので印を付ける
    const multiSupervisor = getSupervisorSlotCount(assessments) >= 2;

    getData().forEach(d => {
      const saved = assessments[itemKey(d)] || {};
      const rating = Number(saved.selfRating ?? saved.rating ?? 0);
      const managerRating = getManagerRating(saved);
      const mgrRatedCount = getManagerRatedCount(saved);
      const mgrPartial = multiSupervisor && mgrRatedCount === 1;
      rows.push({ ...d, rating, managerRating, mgrRatedCount, mgrPartial });
      const mk = `${d.category}::${d.middle}`;
      const m = byMiddle.get(mk);
      if (m) {
        if (rating > 0) {
          m.selfSum += rating;
          m.selfCount += 1;
        }
        if (managerRating > 0) {
          m.mgrSum += managerRating;
          m.mgrCount += 1;
          if (mgrPartial) m.mgrPartialCount += 1;
        }
      }
    });

    const middleList = [...byMiddle.values()]
      .map(m => ({
        ...m,
        avg10: m.selfCount > 0 ? m.selfSum / m.selfCount : 0,
        mgrAvg10: m.mgrCount > 0 ? m.mgrSum / m.mgrCount : 0
      }))
      .sort((a, b) => a.category.localeCompare(b.category) || a.middle.localeCompare(b.middle));

    const rated = rows.filter(r => r.rating > 0);
    const mgrRated = rows.filter(r => r.managerRating > 0);
    const total = getData().length;
    const complete = rated.length === total;
    const mgrComplete = mgrRated.length === total;
    const avg10 = rated.length
      ? rated.reduce((s, r) => s + r.rating, 0) / rated.length
      : 0;
    const mgrAvg10 = mgrRated.length
      ? mgrRated.reduce((s, r) => s + r.managerRating, 0) / mgrRated.length
      : 0;

    return {
      rows,
      middleList,
      rated,
      mgrRated,
      total,
      complete,
      mgrComplete,
      avg10,
      mgrAvg10
    };
  }

  function buildTemplateCommentary(ctx) {
    const {
      userName,
      gradeName,
      avg10,
      mgrAvg10,
      tierLabel,
      middleList,
      minutes
    } = ctx;

    const sorted = [...middleList].sort((a, b) => b.avg10 - a.avg10);
    const top = sorted.slice(0, 3);
    const low = [...sorted].sort((a, b) => a.avg10 - b.avg10).slice(0, 3);

    const topText = top.length
      ? top.map(m => `「${m.middle}」（${m.category}）の平均 ${m.avg10.toFixed(1)} 点`).join("、")
      : "（データ不足）";

    const lowText = low.length
      ? low.map(m => `「${m.middle}」（${m.category}）の平均 ${m.avg10.toFixed(1)} 点`).join("、")
      : "（データ不足）";

    let minutesBlock = "";
    if (minutes && minutes.trim()) {
      const excerpt = minutes.trim().slice(0, 400).replace(/\s+/g, " ");
      minutesBlock =
        `評定MTGの議事録では、${excerpt}${minutes.length > 400 ? "…" : ""}といった記述が見られ、自己評価の数値と照らすと、言語化されている強み・課題とスコアの傾向には一定の整合がみられます。一方で、会話で触れられた具体的エピソードを次期の行動指針に落とし込むことで、数値だけでは見えない実行力の変化も追跡しやすくなります。`;
    } else {
      minutesBlock =
        "評定MTGの議事録は未登録のため、今回の所見は自己評価の数値と中項目別の傾向を中心に整理しています。議事録をアップロードして再分析すると、会話で共有された背景や覚悟、周囲からのフィードバックを織り込んだコメントに更新できます。";
    }

    const text = [
      `${userName || "ユーザー"}さん（${gradeName}）の評価サマリーです。自己評価の平均は ${avg10.toFixed(2)} 点、上司評価（最終査定）の平均は ${mgrAvg10 > 0 ? mgrAvg10.toFixed(2) : "未入力"} 点で、判定は「${tierLabel}」ゾーンに該当します。`,
      `レーダーチャート上では、中項目ごとにばらつきがあり、特に力が出ている領域は ${topText} です。これらは日常業務において既に再現性のある強みとして機能している可能性が高く、チームへの展開や後輩への言語化によって組織資産へ昇華できるでしょう。`,
      `相対的に伸ばしどころとして目立つのは ${lowText} です。ここは単に点数を上げるのではなく、行動指針の「概念」と「説明」に立ち返り、どの場面でどの行動が不足していたかを具体化することが重要です。`,
      minutesBlock,
      `総合すると、現時点の自己認識は${avg10 >= 3.5 ? "おおむね高水準" : avg10 >= 2.5 ? "標準的で改善余地あり" : "慎重な見立て"}にあり、次の評価期間では中項目ごとに「一つ上の職級のステップ文」を意識した行動実験を設定することを推奨します。MTGでは、強みの横展開と弱みの一点突破の両方を議題に置き、数値の根拠となったエピソードを短く共有すると、評価の納得感と納得感のある合意形成につながります。`
    ].join("\n\n");

    if (text.length > 820) return text.slice(0, 817) + "…";
    if (text.length < 780) {
      return (
        text +
        "引き続き、自己評価と他者評価のギャップを定期的に確認し、行動指針を羅針盤として使い続けることが成長の鍵となります。"
      );
    }
    return text;
  }

  async function generateCommentary(ctx) {
    const apiKey =
      localStorage.getItem("rhr-openai-api-key") ||
      (window.APP_ENV && window.APP_ENV.openaiApiKey) ||
      "";

    if (!apiKey) return buildTemplateCommentary(ctx);

    const middleSummary = ctx.middleList
      .map(m => `${m.category}/${m.middle}: 平均${m.avg10.toFixed(1)}`)
      .join("\n");

    const prompt = `あなたは人事評価に詳しいコンサルタントです。以下の自己評価データと評定MTG議事録をもとに、日本語で800文字前後の分析コメントを書いてください。丁寧で具体的に。

【対象者】${ctx.userName}（${ctx.gradeName}）
【総合平均】自己評価 ${ctx.avg10.toFixed(2)} 点 / 上司評価（最終査定） ${ctx.mgrAvg10 > 0 ? ctx.mgrAvg10.toFixed(2) : "未入力"} 点 / 判定 ${ctx.tierLabel}
【中項目別】
${middleSummary}

【評定MTG議事録】
${ctx.minutes || "（なし）"}`;

    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: "簡潔で実務的な評価コメントを書きます。" },
            { role: "user", content: prompt }
          ],
          max_tokens: 1200,
          temperature: 0.6
        })
      });
      if (!res.ok) throw new Error("API error");
      const json = await res.json();
      const content = json.choices?.[0]?.message?.content?.trim();
      if (content) return content;
    } catch {
      /* fallback */
    }
    return buildTemplateCommentary(ctx);
  }

  let radarChart = null;

  function renderRadar(middleList) {
    const canvas = document.getElementById("radarChart");
    const host = document.querySelector(".chart-wrap");
    if (!canvas || !host) return;

    if (typeof Chart === "undefined") {
      host.insertAdjacentHTML(
        "beforeend",
        '<p class="chart-fallback">チャートを読み込めませんでした。ネット接続を確認して再読み込みしてください。</p>'
      );
      return;
    }

    const labels = middleList.map(m => m.middle);
    // 本人評価（赤）: 未入力の中項目は 0 点にせず欠損（線を描かない）
    const values = middleList.map(m => (m.selfCount > 0 ? Number(m.avg10.toFixed(2)) : null));
    // 上司2人の平均（青）: 項目ごとに「点数が入っている上司」の平均 → 中項目で平均。未入力は計算に含めない
    const mgrValues = middleList.map(m => (m.mgrCount > 0 ? Number(m.mgrAvg10.toFixed(2)) : null));
    // 上司1名分の点数しかない項目を含む中項目は、白抜きの点で表示する
    const mgrPartial = middleList.map(m => m.mgrPartialCount > 0);
    const hasPartial = mgrPartial.some((p, i) => p && mgrValues[i] !== null);

    const SELF_COLOR = "#d63c3c";
    const MGR_COLOR = "#2563c9";

    if (radarChart) {
      radarChart.destroy();
      radarChart = null;
    }

    const datasets = [
      {
        label: "本人評価",
        data: values,
        backgroundColor: "rgba(214, 60, 60, 0.10)",
        borderColor: SELF_COLOR,
        borderWidth: 2,
        pointBackgroundColor: SELF_COLOR,
        pointBorderColor: "#fff",
        pointBorderWidth: 1,
        pointRadius: 4,
        spanGaps: true
      },
      {
        label: "上司2人の平均",
        data: mgrValues,
        backgroundColor: "rgba(37, 99, 201, 0.10)",
        borderColor: MGR_COLOR,
        borderWidth: 2,
        pointBackgroundColor: mgrPartial.map(p => (p ? "#fff" : MGR_COLOR)),
        pointBorderColor: mgrPartial.map(p => (p ? MGR_COLOR : "#fff")),
        pointBorderWidth: mgrPartial.map(p => (p ? 2 : 1)),
        pointRadius: mgrPartial.map(p => (p ? 5 : 4)),
        spanGaps: true
      }
    ];

    let note = host.parentElement.querySelector(".chart-note");
    if (!note) {
      note = document.createElement("p");
      note.className = "chart-note";
      host.insertAdjacentElement("afterend", note);
    }
    note.innerHTML =
      "未入力の項目は 0 点にせず、計算から除いています。" +
      (hasPartial
        ? "<br>青の<strong>白抜きの点</strong>は、上司1名分の点数しか入っていない項目を含む中項目です（2人の平均ではありません）。"
        : "");

    radarChart = new Chart(canvas, {
      type: "radar",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        scales: {
          r: {
            min: 0,
            max: 5,
            ticks: { stepSize: 1 },
            pointLabels: { font: { size: 10 } }
          }
        },
        plugins: {
          legend: {
            display: true,
            position: "bottom",
            labels: { font: { size: 11 }, boxWidth: 14 }
          },
          tooltip: {
            callbacks: {
              label(ctx) {
                const v = ctx.raw;
                if (v === null || v === undefined) return `${ctx.dataset.label}: 未入力`;
                const partial = ctx.datasetIndex === 1 && mgrPartial[ctx.dataIndex];
                return `${ctx.dataset.label}: ${v}${partial ? "（上司1名のみの項目を含む）" : ""}`;
              }
            }
          }
        }
      }
    });
  }

  function resolveGradeContext(roomMeta) {
    const H = window.RHR_GRADES;
    if (!H) {
      return {
        before: "未設定",
        after: "—",
        promoTierIndex: 0,
        beforeRank: "L",
        gradeName: "未設定"
      };
    }

    if (roomMeta) {
      const labels = H.roomGradeLabels(roomMeta);
      const g = H.normalizeRoomGrade(roomMeta);
      return {
        before: labels.before,
        after: labels.after || "—",
        promoTierIndex: g.beforeTierIndex,
        beforeRank: g.beforeRank || "L",
        gradeName: labels.after || labels.before
      };
    }

    const tier = localStorage.getItem(MY_GRADE_KEY + "-tier");
    const rank = localStorage.getItem(MY_GRADE_KEY + "-rank");
    if (tier !== null && tier !== "") {
      const tierIndex = Number(tier);
      const label = H.formatGradeLabel(tierIndex, rank || "");
      return {
        before: label,
        after: label,
        promoTierIndex: tierIndex,
        beforeRank: rank || "L",
        gradeName: label
      };
    }

    const legacy = localStorage.getItem(MY_GRADE_KEY) || localStorage.getItem("rhr-guideline-my-grade");
    if (legacy !== null && legacy !== "") {
      const tierIndex = H.tierIndexFromGuidelineIndex(Number(legacy));
      const label = H.formatGradeLabel(tierIndex, "");
      return {
        before: label,
        after: label,
        promoTierIndex: tierIndex,
        beforeRank: "L",
        gradeName: label
      };
    }

    return {
      before: "未設定",
      after: "—",
      promoTierIndex: 0,
      beforeRank: "L",
      gradeName: "未設定"
    };
  }

  function renderPromoScale(tierIndex, beforeRank, finalScore, hasManagerScore) {
    const wrap = document.getElementById("promoScale");
    if (!wrap) return;

    if (!hasManagerScore) {
      wrap.innerHTML =
        '<p class="promo-tier-result">上司評価が未入力のため、最終査定の判定は表示できません。評価シートで上司評価を入力・保存してください。</p>';
      return;
    }

    const isIkusei = Number(tierIndex) === 0;
    const tier = isIkusei
      ? getIkuseiTier(finalScore)
      : getRankAwareJudgment(finalScore, beforeRank);
    const segments = isIkusei ? 2 : 5;
    const left = markerLeftPercent(tier.segment, segments);
    const img = isIkusei ? "assets/ikusei.png" : "assets/ikusei-upper.png";

    wrap.innerHTML = `
      <div class="promo-scale-wrap">
        <img class="promo-scale-img" src="${img}" alt="評価スケール" />
        <div class="promo-marker" style="left: ${left}%">
          <span class="promo-marker-arrow">▼</span>
          <span class="promo-marker-label">${tier.here}</span>
        </div>
      </div>
      <p class="promo-tier-result">判定：<strong>${tier.label}</strong>（上司評価点数 ${finalScore.toFixed(2)} 点）</p>
    `;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderItemTable(rows) {
    const tbody = document.getElementById("itemTableBody");
    if (!tbody) return;
    tbody.innerHTML = rows
      .map(r => {
        const theme = categoryTheme[r.category] || { color: "#5a6269" };
        return `<tr>
          <td><span class="cat-dot" style="background:${theme.color}"></span>${escapeHtml(r.category)}</td>
          <td>${escapeHtml(r.middle)}</td>
          <td>${escapeHtml(r.item)}</td>
          <td class="num">${formatScore(r.rating)}</td>
          <td class="num">${formatScore(r.managerRating)}${r.mgrPartial ? '<span class="mgr-partial">（1名）</span>' : ""}</td>
        </tr>`;
      })
      .join("");
  }

  let uiBound = false;
  let lastStats = null;
  let lastCtx = null;

  function bindUiOnce() {
    if (uiBound) return;
    uiBound = true;

    const minutesTa = document.getElementById("minutesText");
    const apiKeyInput = document.getElementById("apiKeyInput");
    const savedMinutes = localStorage.getItem(MINUTES_KEY);
    if (savedMinutes && minutesTa) minutesTa.value = savedMinutes;
    const savedKey = localStorage.getItem("rhr-openai-api-key");
    if (savedKey && apiKeyInput) apiKeyInput.value = savedKey;

    document.getElementById("minutesFile")?.addEventListener("change", async e => {
      const file = e.target.files?.[0];
      if (!file || !minutesTa) return;
      const text = await file.text();
      minutesTa.value = text;
      localStorage.setItem(MINUTES_KEY, text);
    });

    minutesTa?.addEventListener("change", () => {
      localStorage.setItem(MINUTES_KEY, minutesTa.value);
    });

    apiKeyInput?.addEventListener("change", () => {
      localStorage.setItem("rhr-openai-api-key", apiKeyInput.value.trim());
    });

    document.getElementById("generateBtn")?.addEventListener("click", async () => {
      if (!lastStats || !lastCtx) return;
      const out = document.getElementById("aiCommentary");
      const btn = document.getElementById("generateBtn");
      const minutesTaEl = document.getElementById("minutesText");
      btn.disabled = true;
      out.textContent = "分析を生成しています…";
      localStorage.setItem(MINUTES_KEY, minutesTaEl?.value || "");

      const commentary = await generateCommentary({
        ...lastCtx,
        minutes: minutesTaEl?.value || ""
      });

      out.textContent = commentary;
      btn.disabled = false;
    });
  }

  function showError(err) {
    console.error(err);
    const alertEl = document.getElementById("completionAlert");
    const mainEl = document.getElementById("summaryMain");
    if (alertEl) {
      alertEl.hidden = false;
      alertEl.className = "alert";
      const detail = err && err.message ? `（${err.message}）` : "";
      alertEl.textContent = `表示中にエラーが発生しました。ページを再読み込みしてください。${detail}`;
    }
    if (mainEl) mainEl.hidden = true;
  }

  function showLoading(message) {
    const overlay = document.getElementById("loadingOverlay");
    const msg = document.getElementById("loadingMessage");
    if (!overlay) return;
    if (msg) msg.textContent = message || "読み込み中…";
    overlay.hidden = false;
  }

  function hideLoading() {
    const overlay = document.getElementById("loadingOverlay");
    if (overlay) overlay.hidden = true;
  }

  function setupNavigation(roomId, roomMeta) {
    const backLink = document.getElementById("backLink");
    if (backLink) {
      if (roomId) {
        backLink.href = `viewer.html?room=${encodeURIComponent(roomId)}`;
      } else {
        backLink.href = "viewer.html";
      }
      backLink.textContent = "← 評価シートに戻る";
    }
  }

  async function init() {
    try {
      showLoading("評価データを読み込んでいます…");

      if (!getData().length) {
        hideLoading();
        const alertEl = document.getElementById("completionAlert");
        if (alertEl) {
          alertEl.hidden = false;
          alertEl.className = "alert";
          alertEl.textContent =
            "行動指針データ（guideline-data.js）を読み込めません。index.html と同じフォルダに置いて再読み込みしてください。";
        }
        return;
      }

      let assessments = {};
      let roomMeta = null;
      let roomId = "";

      if (typeof window.__fetchInsightsData === "function") {
        const payload = await window.__fetchInsightsData();
        assessments = payload.assessments || {};
        roomMeta = payload.room || null;
        roomId = payload.roomId || "";
      } else {
        assessments = loadAssessments();
      }

      setupNavigation(roomId, roomMeta);

      document.title = (ENV.title || "行動指針") + " — 自己評価サマリー";
      const envBanner = document.getElementById("envBanner");
      if (ENV.id === "development" && envBanner) {
        envBanner.textContent = "開発環境 — 自己評価サマリー";
        envBanner.hidden = false;
      }

      const userName =
        roomMeta?.employeeName ||
        localStorage.getItem(USER_NAME_KEY) ||
        localStorage.getItem("rhr-guideline-user-name") ||
        "";
      const gradeCtx = resolveGradeContext(roomMeta);
      const gradeName = gradeCtx.gradeName;

      const summaryUser = document.getElementById("summaryUser");
      const summaryGradeBefore = document.getElementById("summaryGradeBefore");
      const summaryGradeAfter = document.getElementById("summaryGradeAfter");
      if (summaryUser) summaryUser.textContent = userName || "（氏名未設定）";
      if (summaryGradeBefore) summaryGradeBefore.textContent = gradeCtx.before;

      const stats = collectRatings(assessments);

      if (summaryGradeAfter) {
        let afterText = gradeCtx.after;
        if (roomMeta && stats.mgrAvg10 > 0 && window.RHR_GRADES) {
          afterText = window.RHR_GRADES.roomGradeLabels(
            { ...roomMeta, managerAvg: stats.mgrAvg10 }
          ).after;
        }
        summaryGradeAfter.textContent = afterText || "—";
      }
      const alertEl = document.getElementById("completionAlert");
      const mainEl = document.getElementById("summaryMain");

      if (stats.rated.length === 0) {
        hideLoading();
        if (alertEl) {
          alertEl.hidden = false;
          alertEl.className = "alert";
          alertEl.textContent =
            roomId
              ? "自己評価がまだありません。評価シートで5段階評価を入力し「すべて保存」を押してから、再度お越しください。"
              : "自己評価がまだありません。評価シートで5段階評価を入力し「保存する」を押してから、再度お越しください。";
        }
        if (mainEl) mainEl.hidden = true;
        return;
      }

      if (alertEl) {
        const warnings = [];
        if (!stats.complete) {
          warnings.push(`自己評価：入力済み ${stats.rated.length} / ${stats.total} 項目`);
        }
        if (stats.mgrRated.length > 0 && !stats.mgrComplete) {
          warnings.push(`上司評価：入力済み ${stats.mgrRated.length} / ${stats.total} 項目`);
        }
        if (warnings.length) {
          alertEl.hidden = false;
          alertEl.className = "alert alert-warn";
          alertEl.textContent = `${warnings.join("、")}。未入力の項目は評価シートで評価・保存してください。`;
        } else {
          alertEl.hidden = true;
        }
      }

      if (mainEl) {
        mainEl.hidden = false;
        mainEl.removeAttribute("hidden");
      }

      const avg10El = document.getElementById("avgScore10");
      const avgMgrEl = document.getElementById("avgScoreManager");
      if (avg10El) avg10El.textContent = stats.avg10.toFixed(2);
      if (avgMgrEl) {
        avgMgrEl.textContent = stats.mgrAvg10 > 0 ? stats.mgrAvg10.toFixed(2) : "—";
      }

      const hasManagerScore = stats.mgrRated.length > 0;
      const tier =
        hasManagerScore
          ? gradeCtx.promoTierIndex === 0
            ? getIkuseiTier(stats.mgrAvg10)
            : getRankAwareJudgment(stats.mgrAvg10, gradeCtx.beforeRank)
          : { label: "未判定" };

      renderPromoScale(
        gradeCtx.promoTierIndex,
        gradeCtx.beforeRank,
        stats.mgrAvg10,
        hasManagerScore
      );
      renderItemTable(stats.rows);

      lastStats = stats;
      lastCtx = {
        userName,
        gradeName,
        avg10: stats.avg10,
        mgrAvg10: stats.mgrAvg10,
        tierLabel: tier.label,
        middleList: stats.middleList
      };

      bindUiOnce();

      if (stats.middleList.length) {
        requestAnimationFrame(() => {
          try {
            renderRadar(stats.middleList);
          } catch (chartErr) {
            console.error(chartErr);
          }
        });
      }
      hideLoading();
    } catch (err) {
      hideLoading();
      showError(err);
    }
  }

  window.initInsights = init;
})();
