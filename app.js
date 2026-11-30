/* ==========================================================================
   Penguin Website — Interactive App Simulator, GitHub Release Sync & Motion
   ========================================================================== */

(() => {
  const REPO_OWNER = "sergiobrey77-ui";
  const REPO_NAME = "penguin";
  const FALLBACK_RELEASES_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`;

  let latestApkUrl = FALLBACK_RELEASES_URL;

  /* ------------------------------------------------------------------------
     1. Navbar scroll state, scroll-progress bar & active section highlight
     ------------------------------------------------------------------------ */
  const navbar = document.getElementById("navbar");
  const navProgress = document.getElementById("navProgress");
  const navLinks = Array.from(document.querySelectorAll(".nav-link"));
  const sections = navLinks
    .map((link) => document.getElementById(link.dataset.section))
    .filter(Boolean);

  let scrollTicking = false;
  function onScroll() {
    if (scrollTicking) return;
    scrollTicking = true;
    requestAnimationFrame(() => {
      const scrollY = window.scrollY;
      const docH = document.documentElement.scrollHeight - window.innerHeight;
      const pct = docH > 0 ? Math.min(100, Math.max(0, (scrollY / docH) * 100)) : 0;

      if (navbar) navbar.classList.toggle("is-scrolled", scrollY > 28);
      if (navProgress) navProgress.style.width = `${pct}%`;

      let currentId = "";
      for (const sec of sections) {
        if (sec.getBoundingClientRect().top <= 180) {
          currentId = sec.id;
        }
      }
      for (const link of navLinks) {
        link.classList.toggle("is-active", link.dataset.section === currentId);
      }
      scrollTicking = false;
    });
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* Mobile menu drawer */
  const mobileBtn = document.getElementById("mobileMenuBtn");
  const mobileMenu = document.getElementById("mobileMenu");
  if (mobileBtn && mobileMenu) {
    mobileBtn.addEventListener("click", () => {
      const open = mobileBtn.getAttribute("aria-expanded") === "true";
      mobileBtn.setAttribute("aria-expanded", String(!open));
      mobileMenu.hidden = open;
    });
    mobileMenu.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", () => {
        mobileBtn.setAttribute("aria-expanded", "false");
        mobileMenu.hidden = true;
      });
    });
  }

  /* ------------------------------------------------------------------------
     2. Staggered Scroll-Reveal Observer
     ------------------------------------------------------------------------ */
  const revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-inview");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );
    revealEls.forEach((el) => observer.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("is-inview"));
  }

  /* ------------------------------------------------------------------------
     3. Cursor Spotlight on Glass Cards & Magnetic Buttons (Desktop)
     ------------------------------------------------------------------------ */
  const finePointer = window.matchMedia("(pointer: fine)").matches;
  if (finePointer) {
    document.querySelectorAll(".spotlight-card").forEach((card) => {
      card.addEventListener("pointermove", (e) => {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - rect.left}px`);
        card.style.setProperty("--my", `${e.clientY - rect.top}px`);
      });
    });

    document.querySelectorAll(".magnetic").forEach((btn) => {
      btn.addEventListener("pointermove", (e) => {
        const rect = btn.getBoundingClientRect();
        const dx = (e.clientX - rect.left - rect.width / 2) * 0.16;
        const dy = (e.clientY - rect.top - rect.height / 2) * 0.16;
        btn.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      });
      btn.addEventListener("pointerleave", () => {
        btn.style.transform = "";
      });
    });

    /* Subtle 3D tilt on Hero Phone Mockup */
    const phoneTilt = document.getElementById("phoneTilt");
    const phoneFrame = phoneTilt?.querySelector(".phone-frame");
    if (phoneTilt && phoneFrame) {
      phoneTilt.addEventListener("pointermove", (e) => {
        const rect = phoneTilt.getBoundingClientRect();
        const nx = (e.clientX - rect.left) / rect.width - 0.5;
        const ny = (e.clientY - rect.top) / rect.height - 0.5;
        phoneFrame.style.transform = `rotateY(${(nx * 10).toFixed(2)}deg) rotateX(${(-ny * 8).toFixed(2)}deg)`;
      });
      phoneTilt.addEventListener("pointerleave", () => {
        phoneFrame.style.transform = "";
      });
    }
  }

  /* ------------------------------------------------------------------------
     4. Live Interactive Penguin Phone Simulator in Hero
     ------------------------------------------------------------------------ */
  const phoneViews = document.querySelectorAll("[data-phone-view]");
  const phoneNav = document.getElementById("phoneNav");
  const phoneNavItems = document.querySelectorAll("[data-phone-tab]");
  const modeBtns = document.querySelectorAll(".app-mode-btn");
  const quotaPill = document.getElementById("phoneQuotaPill");
  const searchBtn = document.getElementById("phoneSearchBtn");
  const orbRings = document.getElementById("phoneOrbRings");
  const matchBanner = document.getElementById("phoneMatchBanner");
  const bannerText = document.getElementById("phoneBannerText");
  const roomBack = document.getElementById("phoneRoomBack");
  const simSend = document.getElementById("phoneSimSend");
  const roomMessages = document.getElementById("phoneRoomMessages");
  const msgCountEl = document.getElementById("phoneMsgCount");
  const revealBar = document.getElementById("phoneRevealBar");
  const miniProfile = document.getElementById("miniProfile");
  const miniHeroToggle = document.getElementById("miniHeroToggle");

  let currentMode = "chat";
  let searching = false;
  let searchTimer = null;
  let simMsgCount = 7;

  const simReplies = [
    { out: "Let's trade playlists right after we unlock!", in: "Deal! 2 more messages left 👀" },
    { out: "Okay this might be the best random match yet", in: "Haha 100%, almost at 10!" },
    { out: "Alright hitting 10 right now ⚡", system: "🎉 10 messages reached! Both tapped Add Friend — profiles revealed." }
  ];
  let simReplyIndex = 0;

  function showPhoneView(viewName) {
    phoneViews.forEach((v) => {
      v.classList.toggle("is-active", v.dataset.phoneView === viewName);
    });
    const inRoom = viewName === "room";
    if (phoneNav) phoneNav.classList.toggle("is-hidden", inRoom);
    phoneNavItems.forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.phoneTab === viewName);
    });
  }

  function showPhoneBanner(text, durationMs = 2600) {
    if (!matchBanner || !bannerText) return;
    bannerText.textContent = text;
    matchBanner.classList.add("is-visible");
    window.clearTimeout(matchBanner._hideT);
    matchBanner._hideT = window.setTimeout(() => {
      matchBanner.classList.remove("is-visible");
    }, durationMs);
  }

  function stopSimSearch() {
    searching = false;
    window.clearTimeout(searchTimer);
    searchBtn?.classList.remove("is-searching");
    orbRings?.classList.remove("is-searching");
  }

  phoneNavItems.forEach((btn) => {
    btn.addEventListener("click", () => {
      stopSimSearch();
      showPhoneView(btn.dataset.phoneTab);
    });
  });

  modeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (searching) return;
      currentMode = btn.dataset.mode;
      modeBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
      if (quotaPill) quotaPill.hidden = currentMode !== "voice";
    });
  });

  if (searchBtn) {
    searchBtn.addEventListener("click", () => {
      if (searching) {
        stopSimSearch();
        showPhoneBanner("Search stopped");
        return;
      }
      searching = true;
      searchBtn.classList.add("is-searching");
      orbRings?.classList.add("is-searching");

      searchTimer = window.setTimeout(() => {
        stopSimSearch();
        if (currentMode === "voice") {
          showPhoneBanner("Voice match connected · 08:00 free call", 3200);
        } else {
          showPhoneBanner("Matched with Adélie Penguin!", 2000);
          window.setTimeout(() => showPhoneView("room"), 420);
        }
      }, 1750);
    });
  }

  roomBack?.addEventListener("click", () => showPhoneView("search"));

  simSend?.addEventListener("click", () => {
    if (!roomMessages) return;
    if (simReplyIndex >= simReplies.length) {
      showPhoneView("chats");
      return;
    }
    const pair = simReplies[simReplyIndex++];
    simMsgCount = Math.min(10, simMsgCount + 1);
    if (msgCountEl) msgCountEl.textContent = String(simMsgCount);
    if (revealBar) revealBar.style.width = `${simMsgCount * 10}%`;

    const outEl = document.createElement("div");
    outEl.className = "msg msg-out";
    outEl.textContent = pair.out;
    roomMessages.appendChild(outEl);
    roomMessages.scrollTop = roomMessages.scrollHeight;

    window.setTimeout(() => {
      const nextEl = document.createElement("div");
      nextEl.className = pair.system ? "msg msg-system" : "msg msg-in";
      nextEl.textContent = pair.system || pair.in;
      roomMessages.appendChild(nextEl);
      roomMessages.scrollTop = roomMessages.scrollHeight;
    }, 480);
  });

  miniHeroToggle?.addEventListener("click", () => {
    miniProfile?.classList.toggle("is-expanded");
  });

  /* ------------------------------------------------------------------------
     5. How It Works Interactive 4-Step Storyteller (Click + Gentle Auto-Cycle)
     ------------------------------------------------------------------------ */
  const storySteps = Array.from(document.querySelectorAll(".story-step"));
  const storyPanels = Array.from(document.querySelectorAll(".story-panel"));
  let activeStep = 0;
  let storyTimer = null;

  function setStoryStep(index) {
    activeStep = index;
    storySteps.forEach((btn, i) => {
      const on = i === index;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    storyPanels.forEach((panel, i) => {
      panel.classList.toggle("is-active", i === index);
    });
  }

  function startStoryCycle() {
    window.clearInterval(storyTimer);
    storyTimer = window.setInterval(() => {
      setStoryStep((activeStep + 1) % storySteps.length);
    }, 5200);
  }

  storySteps.forEach((btn, idx) => {
    btn.addEventListener("click", () => {
      setStoryStep(idx);
      startStoryCycle();
    });
  });

  if (storySteps.length > 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    startStoryCycle();
  }

  /* ------------------------------------------------------------------------
     6. FAQ Accordion
     ------------------------------------------------------------------------ */
  document.querySelectorAll(".faq-item").forEach((item) => {
    const trigger = item.querySelector(".faq-trigger");
    trigger?.addEventListener("click", () => {
      const isOpen = item.classList.contains("is-open");
      document.querySelectorAll(".faq-item.is-open").forEach((other) => {
        if (other !== item) {
          other.classList.remove("is-open");
          other.querySelector(".faq-trigger")?.setAttribute("aria-expanded", "false");
        }
      });
      item.classList.toggle("is-open", !isOpen);
      trigger.setAttribute("aria-expanded", String(!isOpen));
    });
  });

  /* ------------------------------------------------------------------------
     7. Live GitHub Releases API Sync (Auto-detects latest Penguin APK!)
     ------------------------------------------------------------------------ */
  async function syncLatestRelease() {
    const tagEl = document.getElementById("heroReleaseTag");
    const verEl = document.getElementById("metaVersion");
    const sizeEl = document.getElementById("metaSize");
    const dateEl = document.getElementById("metaDate");
    const primaryBtn = document.getElementById("primaryDownloadBtn");
    const primaryLabel = document.getElementById("primaryDownloadLabel");

    try {
      const res = await fetch(
        `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases?per_page=1`,
        { headers: { Accept: "application/vnd.github+json" } }
      );
      if (!res.ok) return;
      const releases = await res.json();
      if (!Array.isArray(releases) || releases.length === 0) return;

      const latest = releases[0];
      const tag = latest.tag_name || "v0.1.0-alpha";
      const isAlpha = Boolean(latest.prerelease) || /alpha|beta|test/i.test(tag);
      const apkAsset = Array.isArray(latest.assets)
        ? latest.assets.find((a) => String(a.name || "").toLowerCase().endsWith(".apk"))
        : null;

      if (tagEl) tagEl.textContent = `${tag} · ${isAlpha ? "Android Alpha APK" : "Android APK"}`;
      if (verEl) verEl.textContent = tag;

      if (latest.published_at && dateEl) {
        const dt = new Date(latest.published_at);
        dateEl.textContent = dt.toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric"
        });
      }

      if (apkAsset && apkAsset.browser_download_url) {
        latestApkUrl = apkAsset.browser_download_url;
        if (sizeEl && typeof apkAsset.size === "number") {
          sizeEl.textContent = `${(apkAsset.size / (1024 * 1024)).toFixed(1)} MB`;
        }
        if (primaryBtn) primaryBtn.href = latestApkUrl;
        if (primaryLabel) {
          primaryLabel.textContent = isAlpha
            ? `Download Alpha (${tag})`
            : `Download ${tag} APK`;
        }
        document.querySelectorAll(".js-apk-download").forEach((el) => {
          if (el.id !== "primaryDownloadBtn") el.href = "#download";
        });
      } else if (latest.html_url) {
        latestApkUrl = latest.html_url;
        if (primaryBtn) primaryBtn.href = latestApkUrl;
      }
    } catch (_) {
      // Offline or rate-limited: fallback link to GitHub Releases stays intact
    }
  }
  syncLatestRelease();

  /* ------------------------------------------------------------------------
     8. QR Code Download Modal
     ------------------------------------------------------------------------ */
  const qrModal = document.getElementById("qrModal");
  const openQrBtn = document.getElementById("openQrBtn");
  const closeQrBtn = document.getElementById("closeQrBtn");
  const qrCodeImg = document.getElementById("qrCodeImg");
  const qrTargetUrl = document.getElementById("qrTargetUrl");
  const copyUrlBtn = document.getElementById("copyUrlBtn");

  function openQrModal() {
    if (!qrModal) return;
    const url = latestApkUrl || FALLBACK_RELEASES_URL;
    if (qrTargetUrl) qrTargetUrl.textContent = url;
    if (qrCodeImg) {
      qrCodeImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=6&color=0A0A0F&bgcolor=FFFFFF&data=${encodeURIComponent(url)}`;
    }
    qrModal.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeQrModal() {
    if (!qrModal) return;
    qrModal.hidden = true;
    document.body.style.overflow = "";
  }

  openQrBtn?.addEventListener("click", openQrModal);
  closeQrBtn?.addEventListener("click", closeQrModal);
  qrModal?.addEventListener("click", (e) => {
    if (e.target === qrModal) closeQrModal();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && qrModal && !qrModal.hidden) closeQrModal();
  });

  copyUrlBtn?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(latestApkUrl || FALLBACK_RELEASES_URL);
      copyUrlBtn.textContent = "Copied!";
      window.setTimeout(() => (copyUrlBtn.textContent = "Copy"), 1800);
    } catch (_) {
      copyUrlBtn.textContent = "Copied";
    }
  });

  const yearEl = document.getElementById("yearNow");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());
})();
