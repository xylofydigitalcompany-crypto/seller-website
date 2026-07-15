/* =========================================================================
   ShopEarn — Seller Dashboard Controller
   Vanilla JS, Firebase compat SDK (app, auth, firestore, storage)
   ========================================================================= */

/* ---------------------------------------------------------------------
   Firebase init
--------------------------------------------------------------------- */
const firebaseConfig = {
  apiKey: "AIzaSyCgnHRtenBe0K48Y7KaoNieGy-HOvAjpO4",
  authDomain: "bazaarprodemo.firebaseapp.com",
  projectId: "bazaarprodemo",
  storageBucket: "bazaarprodemo.firebasestorage.app",
  messagingSenderId: "500919238869",
  appId: "1:500919238869:web:31671197977bacf8c9625c",
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();
const storage = firebase.storage();

/* ---------------------------------------------------------------------
   Cloudinary (used ONLY for product images — everything else unchanged)
--------------------------------------------------------------------- */
const CLOUDINARY_CLOUD_NAME = "v00co0w5";
const CLOUDINARY_UPLOAD_PRESET = "Shop Earn";

async function uploadToCloudinary(file) {
  const url = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`;
  const formData = new FormData();
  formData.append("file", file);
  formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);

  const response = await fetch(url, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error("Image upload failed.");
  }

  const data = await response.json();
  return data.secure_url;
}

async function uploadVideoToCloudinary(file) {
  const url = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/video/upload`;
  const formData = new FormData();
  formData.append("file", file);
  formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);

  const response = await fetch(url, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error("Video upload failed. Your Cloudinary upload preset may need to allow video.");
  }

  const data = await response.json();
  return data.secure_url;
}

/* ---------------------------------------------------------------------
   State
--------------------------------------------------------------------- */
let currentUid = null;
let currentUserDoc = null;

let unsubscribers = []; // all active onSnapshot listeners

let productsCache = [];   // array of {id, ...data}
let ordersCache = [];     // array of {id, ...data}
let payoutsCache = [];    // array of {id, ...data}

let editingProductId = null;
let currentProductImages = [];   // array of Cloudinary URLs for the product being added/edited
let currentProductVideoUrl = ""; // Cloudinary URL for the product's optional video

/* ---------------------------------------------------------------------
   Store Decor state
--------------------------------------------------------------------- */
const STORE_THEMES = [
  {
    id: "classic",
    name: "Classic Forest",
    description: "Warm ledger tones — deep green & gold.",
    preview: ["#1F3A2E", "#C9962E", "#F4EDE0"],
  },
  {
    id: "vibrant",
    name: "Vibrant Bazaar",
    description: "Bold gradient — energetic and eye-catching.",
    preview: ["#FF6B35", "#EC4899", "#7C3AED"],
  },
  {
    id: "mono",
    name: "Minimal Mono",
    description: "Clean black & white — lets products shine.",
    preview: ["#111111", "#666666", "#FFFFFF"],
  },
];

let storeSettings = {
  theme: "classic",
  design: null,
  logoUrl: "",
  coverUrl: "",
  banners: [],
  featuredProductIds: [null, null, null, null, null],
};



/* =========================================================================
   Utilities
   ========================================================================= */

function money(amount) {
  const n = Number(amount) || 0;
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDate(ts) {
  if (!ts) return "";
  let d;
  if (typeof ts.toDate === "function") {
    d = ts.toDate();
  } else if (ts instanceof Date) {
    d = ts;
  } else {
    d = new Date(ts);
  }
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }) + " " + d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function setStatValue(key, value) {
  const el = document.querySelector(`[data-value="${key}"]`);
  if (el) el.textContent = value;
}

let toastTimer = null;
function showToast(message) {
  const toastEl = document.getElementById("toast");
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.hidden = false;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("show");
    toastEl.hidden = true;
  }, 3000);
}

function trackUnsub(fn) {
  unsubscribers.push(fn);
}

function detachAllListeners() {
  unsubscribers.forEach((unsub) => {
    try {
      unsub();
    } catch (e) {
      /* no-op */
    }
  });
  unsubscribers = [];
  productsCache = [];
  ordersCache = [];
  payoutsCache = [];
}

/* =========================================================================
   Authentication
   ========================================================================= */

function initAuthViewToggle() {
  const loginView = document.getElementById("loginView");
  const registerView = document.getElementById("registerView");
  const showRegisterLink = document.getElementById("showRegisterLink");
  const showLoginLink = document.getElementById("showLoginLink");

  function clearErrors() {
    const loginError = document.getElementById("loginError");
    const registerError = document.getElementById("registerError");
    if (loginError) loginError.hidden = true;
    if (registerError) registerError.hidden = true;
  }

  if (showRegisterLink) {
    showRegisterLink.addEventListener("click", () => {
      loginView.hidden = true;
      registerView.hidden = false;
      clearErrors();
    });
  }

  if (showLoginLink) {
    showLoginLink.addEventListener("click", () => {
      registerView.hidden = true;
      loginView.hidden = false;
      clearErrors();
    });
  }
}

function setButtonLoading(btn, isLoading) {
  if (!btn) return;
  const label = btn.querySelector(".btn-label");
  const spinner = btn.querySelector(".btn-spinner");
  btn.disabled = isLoading;
  if (spinner) spinner.hidden = !isLoading;
  if (label) label.style.opacity = isLoading ? "0" : "1";
}

function initPasswordToggles() {
  document.querySelectorAll(".password-toggle-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.getAttribute("data-target"));
      const icon = btn.querySelector(".material-icons-round");
      if (!target) return;
      const isPassword = target.type === "password";
      target.type = isPassword ? "text" : "password";
      if (icon) icon.textContent = isPassword ? "visibility_off" : "visibility";
    });
  });
}

function initForgotPassword() {
  const link = document.getElementById("forgotPasswordLink");
  if (!link) return;
  link.addEventListener("click", async () => {
    const emailField = document.getElementById("loginEmail");
    const prefill = emailField ? emailField.value.trim() : "";
    const email = window.prompt("Enter your account email to receive a reset link:", prefill);
    if (!email) return;
    try {
      await auth.sendPasswordResetEmail(email);
      showToast("Password reset email sent. Check your inbox.");
    } catch (error) {
      showToast(friendlyAuthError(error));
    }
  });
}

function friendlyAuthError(error) {
  const code = error && error.code ? error.code : "";
  switch (code) {
    case "auth/wrong-password":
      return "Incorrect password. Please try again.";
    case "auth/user-not-found":
      return "No account found with that email.";
    case "auth/invalid-email":
      return "That email address doesn't look right.";
    case "auth/email-already-in-use":
      return "An account with that email already exists.";
    case "auth/weak-password":
      return "Password should be at least 6 characters.";
    case "auth/invalid-credential":
      return "Incorrect email or password. Please try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    default:
      return (error && error.message) || "Something went wrong. Please try again.";
  }
}

function initLoginForm() {
  const form = document.getElementById("loginForm");
  const errorEl = document.getElementById("loginError");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.textContent = "";
    errorEl.hidden = true;

    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;
    const submitBtn = document.getElementById("loginSubmitBtn");

    setButtonLoading(submitBtn, true);
    try {
      await auth.signInWithEmailAndPassword(email, password);
    } catch (error) {
      errorEl.textContent = friendlyAuthError(error);
      errorEl.hidden = false;
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

function initRegisterForm() {
  const form = document.getElementById("registerForm");
  const errorEl = document.getElementById("registerError");
  const submitBtn = document.getElementById("registerSubmitBtn");
  if (!form) return;

  const cnicPhotoInput = document.getElementById("registerCnicPhoto");
  const cnicPreview = document.getElementById("registerCnicPreview");
  if (cnicPhotoInput && cnicPreview) {
    cnicPhotoInput.addEventListener("change", () => {
      const file = cnicPhotoInput.files && cnicPhotoInput.files[0];
      if (file) {
        cnicPreview.src = URL.createObjectURL(file);
        cnicPreview.hidden = false;
      } else {
        cnicPreview.hidden = true;
      }
    });
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.textContent = "";
    errorEl.hidden = true;

    const shopName = document.getElementById("registerShopName").value.trim();
    const phone = document.getElementById("registerPhone").value.trim();
    const email = document.getElementById("registerEmail").value.trim();
    const cnicNumber = document.getElementById("registerCnicNumber").value.trim();
    const cnicExpiry = document.getElementById("registerCnicExpiry").value;
    const bankAccountTitle = document.getElementById("registerBankAccountTitle").value.trim();
    const bankAccountNumber = document.getElementById("registerBankAccountNumber").value.trim();
    const password = document.getElementById("registerPassword").value;
    const cnicFile = cnicPhotoInput.files && cnicPhotoInput.files[0];

    if (!shopName) {
      errorEl.textContent = "Please enter a shop name.";
      errorEl.hidden = false;
      return;
    }
    if (!cnicNumber || !cnicExpiry) {
      errorEl.textContent = "Please enter your CNIC number and expiry date.";
      errorEl.hidden = false;
      return;
    }
    if (!cnicFile) {
      errorEl.textContent = "Please upload a photo of your CNIC.";
      errorEl.hidden = false;
      return;
    }
    if (!bankAccountTitle || !bankAccountNumber) {
      errorEl.textContent = "Please enter your bank account details.";
      errorEl.hidden = false;
      return;
    }

    setButtonLoading(submitBtn, true);

    try {
      const cred = await auth.createUserWithEmailAndPassword(email, password);
      const uid = cred.user.uid;

      const cnicPhotoUrl = await uploadToCloudinary(cnicFile);

      const myReferralCode = uid.slice(0, 8).toUpperCase();
      const address = document.getElementById("registerAddress").value.trim();
      const city = document.getElementById("registerCity").value.trim();
      const postal = document.getElementById("registerPostal").value.trim();

      await db.collection("users").doc(uid).set({
        email,
        role: "seller",
        referralCode: myReferralCode,
        referredBy: null,
        sellerProfile: {
          shopName,
          phone,
          verified: false,
          cnicNumber,
          cnicExpiry,
          cnicPhotoUrl,
          bankAccountTitle,
          bankAccountNumber,
          address,
          city,
          postal,
        },
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      });
      // onAuthStateChanged will pick up from here
    } catch (error) {
      errorEl.textContent = friendlyAuthError(error);
      errorEl.hidden = false;
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

function initLogout() {
  const btn = document.getElementById("logoutBtn");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    try {
      await auth.signOut();
    } catch (error) {
      showToast("Couldn't sign out. Please try again.");
    }
  });
}

function showAuthOverlay() {
  const overlay = document.getElementById("authOverlay");
  const pending = document.getElementById("pendingOverlay");
  const app = document.getElementById("app");
  const loginView = document.getElementById("loginView");
  const registerView = document.getElementById("registerView");
  if (overlay) overlay.hidden = false;
  if (pending) pending.hidden = true;
  if (app) app.hidden = true;
  if (loginView) loginView.hidden = false;
  if (registerView) registerView.hidden = true;
}

function showApp() {
  const overlay = document.getElementById("authOverlay");
  const pending = document.getElementById("pendingOverlay");
  const app = document.getElementById("app");
  if (overlay) overlay.hidden = true;
  if (pending) pending.hidden = true;
  if (app) app.hidden = false;
}

function showPendingOverlay(sellerProfile) {
  const overlay = document.getElementById("authOverlay");
  const pending = document.getElementById("pendingOverlay");
  const app = document.getElementById("app");
  if (overlay) overlay.hidden = true;
  if (app) app.hidden = true;
  if (pending) pending.hidden = false;

  const nameEl = document.getElementById("pendingShopName");
  if (nameEl) {
    nameEl.textContent = (sellerProfile && sellerProfile.shopName) || "Seller";
  }
}

function initPendingLogout() {
  const btn = document.getElementById("pendingLogoutBtn");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    try {
      await auth.signOut();
    } catch (error) {
      showToast("Couldn't sign out. Please try again.");
    }
  });
}

function populateSellerHeader(sellerProfile) {
  const shopNameDisplay = document.getElementById("shopNameDisplay");
  const verifiedBadge = document.getElementById("verifiedBadge");

  if (shopNameDisplay) {
    shopNameDisplay.textContent = (sellerProfile && sellerProfile.shopName) || "";
  }
  if (verifiedBadge) {
    verifiedBadge.hidden = !(sellerProfile && sellerProfile.verified);
  }
}

function initAuthStateListener() {
  auth.onAuthStateChanged(async (user) => {
    if (user) {
      try {
        const snap = await db.collection("users").doc(user.uid).get();

        if (!snap.exists || snap.data().role !== "seller") {
          const loginError = document.getElementById("loginError");
          if (loginError) {
            loginError.textContent = "This account isn't registered as a seller.";
            loginError.hidden = false;
          }
          await auth.signOut();
          return;
        }

        currentUid = user.uid;
        currentUserDoc = snap.data();

        const isVerified = !!(currentUserDoc.sellerProfile && currentUserDoc.sellerProfile.verified);

        if (!isVerified) {
          showPendingOverlay(currentUserDoc.sellerProfile);
          return;
        }

        showApp();
        populateSellerHeader(currentUserDoc.sellerProfile);
        storeSettings = Object.assign(
          { theme: "classic", design: null, logoUrl: "", coverUrl: "", banners: [], featuredProductIds: [null, null, null, null, null] },
          currentUserDoc.storeSettings || {}
        );
        if (!storeSettings.featuredProductIds || storeSettings.featuredProductIds.length < 5) {
          storeSettings.featuredProductIds = [
            (storeSettings.featuredProductIds && storeSettings.featuredProductIds[0]) || null,
            (storeSettings.featuredProductIds && storeSettings.featuredProductIds[1]) || null,
            (storeSettings.featuredProductIds && storeSettings.featuredProductIds[2]) || null,
            (storeSettings.featuredProductIds && storeSettings.featuredProductIds[3]) || null,
            (storeSettings.featuredProductIds && storeSettings.featuredProductIds[4]) || null,
          ];
        }
        attachAllListeners(currentUid);
      } catch (error) {
        const loginError = document.getElementById("loginError");
        if (loginError) {
          loginError.textContent = "Couldn't load your account. Please try again.";
          loginError.hidden = false;
        }
        await auth.signOut();
      }
    } else {
      currentUid = null;
      currentUserDoc = null;
      detachAllListeners();
      showAuthOverlay();
    }
  });
}

/* =========================================================================
   Navigation
   ========================================================================= */

const SECTION_TITLES = {
  dashboard: "Dashboard",
  products: "My Products",
  orders: "Orders",
  earnings: "Earnings",
  decor: "Store Decor",
  preview: "Store Preview",
  profile: "Profile",
};

function goToSection(section) {
  const navItems = document.querySelectorAll(".nav-item[data-section]");
  const sectionTitle = document.getElementById("sectionTitle");

  navItems.forEach((n) => n.classList.remove("active"));
  const matchingNav = document.querySelector(`.nav-item[data-section="${section}"]`);
  if (matchingNav) matchingNav.classList.add("active");

  document.querySelectorAll(".page-section").forEach((page) => {
    if (page.id === `section-${section}`) {
      page.classList.add("active");
    } else {
      page.classList.remove("active");
    }
  });

  if (sectionTitle) {
    sectionTitle.textContent = SECTION_TITLES[section] || "";
  }

  if (section === "profile") {
    populateProfileForm();
  }

  if (section === "decor") {
    renderThemeGrid();
    renderDesignEditor();
    renderBannerList();
  }

  if (section === "preview") {
    renderStorePreview();
  }

  const sidebar = document.getElementById("sidebar");
  const scrim = document.getElementById("sidebarScrim");
  if (sidebar) sidebar.classList.remove("open");
  if (scrim) scrim.classList.remove("visible");
}

function initNavigation() {
  const navItems = document.querySelectorAll(".nav-item[data-section]");
  const sidebar = document.getElementById("sidebar");
  const scrim = document.getElementById("sidebarScrim");
  const menuToggle = document.getElementById("menuToggle");

  function closeSidebar() {
    if (sidebar) sidebar.classList.remove("open");
    if (scrim) scrim.classList.remove("visible");
  }

  function openSidebar() {
    if (sidebar) sidebar.classList.add("open");
    if (scrim) scrim.classList.add("visible");
  }

  navItems.forEach((item) => {
    item.addEventListener("click", () => {
      goToSection(item.getAttribute("data-section"));
    });
  });

  if (menuToggle) {
    menuToggle.addEventListener("click", () => {
      if (sidebar && sidebar.classList.contains("open")) {
        closeSidebar();
      } else {
        openSidebar();
      }
    });
  }

  if (scrim) {
    scrim.addEventListener("click", closeSidebar);
  }
}

function initDashboardShortcuts() {
  const statSectionMap = {
    productsListed: "products",
    openOrders: "orders",
    totalSales: "earnings",
    pendingPayout: "earnings",
  };

  document.querySelectorAll(".stat-card[data-stat]").forEach((card) => {
    const stat = card.getAttribute("data-stat");
    const targetSection = statSectionMap[stat];
    if (!targetSection) return;
    card.style.cursor = "pointer";
    card.addEventListener("click", () => goToSection(targetSection));
  });

  const recentOrdersList = document.getElementById("recentOrdersList");
  if (recentOrdersList) {
    recentOrdersList.style.cursor = "pointer";
    recentOrdersList.addEventListener("click", () => goToSection("orders"));
  }
}

/* =========================================================================
   Products
   ========================================================================= */

function attachProductsListener(uid) {
  const unsub = db
    .collection("products")
    .where("sellerUid", "==", uid)
    .onSnapshot(
      (snapshot) => {
        productsCache = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        renderProducts();
        updateDashboardStats();
        renderOrders();
      },
      (error) => {
        console.error("products listener error:", error);
      }
    );
  trackUnsub(unsub);
}

function renderProducts() {
  const grid = document.getElementById("productsGrid");
  const empty = document.getElementById("productsEmpty");
  if (!grid) return;

  if (productsCache.length === 0) {
    grid.innerHTML = "";
    if (empty) empty.hidden = false;
    return;
  }

  if (empty) empty.hidden = true;

  grid.innerHTML = productsCache
    .map((product) => {
      const stock = Number(product.stock) || 0;
      const lowStock = stock <= 5;
      const imageUrl = product.imageUrl
        ? escapeHtml(product.imageUrl)
        : "";

      return `
        <div class="product-card" data-product-id="${escapeHtml(product.id)}">
          ${
            imageUrl
              ? `<img class="product-card-image" src="${imageUrl}" alt="${escapeHtml(
                  product.name || ""
                )}" />`
              : `<div class="product-card-image product-card-image--placeholder"></div>`
          }
          <div class="product-card-body">
            <div class="product-card-name">${escapeHtml(product.name || "Untitled product")}</div>
            <div class="product-card-category">${escapeHtml(product.category || "")}</div>
            <div class="product-card-price">${money(product.price)}</div>
            <div class="product-card-stock ${lowStock ? "product-card-stock--low" : ""}">
              ${lowStock ? "Low stock: " : "Stock: "}${stock}
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  grid.querySelectorAll(".product-card").forEach((card) => {
    card.addEventListener("click", () => {
      const id = card.getAttribute("data-product-id");
      const product = productsCache.find((p) => p.id === id);
      if (product) openProductModal(product);
    });
  });
}

function openProductModal(product) {
  const modal = document.getElementById("productModal");
  const formError = document.getElementById("productFormError");
  const deleteBtn = document.getElementById("productDeleteBtn");

  if (formError) {
    formError.textContent = "";
    formError.hidden = true;
  }

  if (product) {
    editingProductId = product.id;
    document.getElementById("productId").value = product.id;
    document.getElementById("productName").value = product.name || "";
    document.getElementById("productDescription").value = product.description || "";
    document.getElementById("productPrice").value = product.price != null ? product.price : "";
    document.getElementById("productStock").value = product.stock != null ? product.stock : "";
    document.getElementById("productCategory").value = product.category || "";
    updateEarningPreview();
    document.getElementById("productImageFile").value = "";
    currentProductImages = Array.isArray(product.images) && product.images.length
      ? [...product.images]
      : (product.imageUrl ? [product.imageUrl] : []);
    renderProductImagePreviewGrid();

    document.getElementById("productVideoFile").value = "";
    currentProductVideoUrl = product.videoUrl || "";
    updateVideoPreview();

    const featuredCheckbox = document.getElementById("productFeatured");
    if (featuredCheckbox) featuredCheckbox.checked = !!product.isFeatured;
    if (deleteBtn) deleteBtn.hidden = false;
  } else {
    editingProductId = null;
    document.getElementById("productForm").reset();
    document.getElementById("productId").value = "";
    if (deleteBtn) deleteBtn.hidden = true;
    currentProductImages = [];
    renderProductImagePreviewGrid();
    currentProductVideoUrl = "";
    updateVideoPreview();
    updateEarningPreview();
  }
  updateFeaturedCheckboxState();
  if (modal) modal.hidden = false;
}

function renderProductImagePreviewGrid() {
  const grid = document.getElementById("productImagePreviewGrid");
  if (!grid) return;
  grid.innerHTML = currentProductImages
    .map(
      (url, idx) => `
      <div class="product-image-preview-item">
        <img src="${escapeHtml(url)}" alt="Product photo ${idx + 1}" />
        ${idx === 0 ? '<span class="primary-badge">Main</span>' : ""}
        <button type="button" class="remove-image-btn" data-index="${idx}" title="Remove photo">
          <span class="material-icons-round">close</span>
        </button>
      </div>`
    )
    .join("");

  grid.querySelectorAll(".remove-image-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.getAttribute("data-index"), 10);
      currentProductImages.splice(idx, 1);
      renderProductImagePreviewGrid();
    });
  });
}

function updateVideoPreview() {
  const preview = document.getElementById("productVideoPreview");
  const removeBtn = document.getElementById("productVideoRemoveBtn");
  if (!preview) return;
  if (currentProductVideoUrl) {
    preview.src = currentProductVideoUrl;
    preview.hidden = false;
    if (removeBtn) removeBtn.hidden = false;
  } else {
    preview.src = "";
    preview.hidden = true;
    if (removeBtn) removeBtn.hidden = true;
  }
}

function closeProductModal() {
  const modal = document.getElementById("productModal");
  if (modal) modal.hidden = true;
  editingProductId = null;
}

function updateEarningPreview() {
  const priceInput = document.getElementById("productPrice");
  const priceEl = document.getElementById("breakdownPrice");
  const feeEl = document.getElementById("breakdownFee");
  const earningEl = document.getElementById("breakdownEarning");
  if (!priceInput || !priceEl || !feeEl || !earningEl) return;

  const price = parseFloat(priceInput.value);
  const safePrice = isNaN(price) || price < 0 ? 0 : price;
  const fee = safePrice * 0.30;
  const earning = safePrice * 0.70;

  priceEl.textContent = money(safePrice);
  feeEl.textContent = "-" + money(fee);
  earningEl.textContent = money(earning);
}

function initProductModal() {
  const addBtn = document.getElementById("addProductBtn");
  const modal = document.getElementById("productModal");
  const form = document.getElementById("productForm");
  const deleteBtn = document.getElementById("productDeleteBtn");
  const formError = document.getElementById("productFormError");

  if (addBtn) {
    addBtn.addEventListener("click", () => openProductModal(null));
  }

  const productPriceInput = document.getElementById("productPrice");
  if (productPriceInput) {
    productPriceInput.addEventListener("input", updateEarningPreview);
  }

  const productImageFile = document.getElementById("productImageFile");
  if (productImageFile) {
    productImageFile.addEventListener("change", async () => {
      const files = Array.from(productImageFile.files || []);
      if (!files.length) return;

      const remainingSlots = 6 - currentProductImages.length;
      if (remainingSlots <= 0) {
        showToast("You can add up to 6 photos per product.");
        productImageFile.value = "";
        return;
      }
      const filesToUpload = files.slice(0, remainingSlots);

      showToast("Uploading photo" + (filesToUpload.length > 1 ? "s" : "") + "...");
      try {
        for (const file of filesToUpload) {
          const url = await uploadToCloudinary(file);
          currentProductImages.push(url);
          renderProductImagePreviewGrid();
        }
        showToast("Photo" + (filesToUpload.length > 1 ? "s" : "") + " uploaded.");
      } catch (error) {
        console.error("product image upload error:", error);
        showToast("Couldn't upload one of the photos. Please try again.");
      } finally {
        productImageFile.value = "";
      }
    });
  }

  const productVideoFile = document.getElementById("productVideoFile");
  const productVideoRemoveBtn = document.getElementById("productVideoRemoveBtn");
  if (productVideoFile) {
    productVideoFile.addEventListener("change", async () => {
      const file = productVideoFile.files && productVideoFile.files[0];
      if (!file) return;

      const preview = document.getElementById("productVideoPreview");
      if (preview) {
        preview.src = URL.createObjectURL(file);
        preview.hidden = false;
      }

      showToast("Uploading video... this may take a moment.");
      try {
        currentProductVideoUrl = await uploadVideoToCloudinary(file);
        if (productVideoRemoveBtn) productVideoRemoveBtn.hidden = false;
        showToast("Video uploaded.");
      } catch (error) {
        console.error("product video upload error:", error);
        showToast("Couldn't upload the video. Please try again.");
        updateVideoPreview();
      } finally {
        productVideoFile.value = "";
      }
    });
  }

  if (productVideoRemoveBtn) {
    productVideoRemoveBtn.addEventListener("click", () => {
      currentProductVideoUrl = "";
      productVideoFile.value = "";
      updateVideoPreview();
    });
  }

  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeProductModal();
    });
  }

  document.querySelectorAll("[data-close-product-modal]").forEach((el) => {
    el.addEventListener("click", closeProductModal);
  });

  const closeBtn = document.getElementById("productModalCloseBtn");
  if (closeBtn) closeBtn.addEventListener("click", closeProductModal);

  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (formError) {
        formError.textContent = "";
        formError.hidden = true;
      }

      const id = document.getElementById("productId").value;
      const name = document.getElementById("productName").value.trim();
      const description = document.getElementById("productDescription").value.trim();
      const price = parseFloat(document.getElementById("productPrice").value);
      const stock = parseInt(document.getElementById("productStock").value, 10);
      const category = document.getElementById("productCategory").value.trim();
      const isFeatured = document.getElementById("productFeatured")?.checked || false;

      if (!name) {
        if (formError) {
          formError.textContent = "Product name is required.";
          formError.hidden = false;
        }
        return;
      }
      if (isNaN(price) || price < 0) {
        if (formError) {
          formError.textContent = "Please enter a valid price.";
          formError.hidden = false;
        }
        return;
      }
      if (isNaN(stock) || stock < 0) {
        if (formError) {
          formError.textContent = "Please enter a valid stock quantity.";
          formError.hidden = false;
        }
        return;
      }
      if (!category) {
        if (formError) {
          formError.textContent = "Please select or enter a category.";
          formError.hidden = false;
        }
        return;
      }
      if (isFeatured) {
        const featuredCount = productsCache.filter((p) => p.isFeatured && p.id !== id).length;
        if (featuredCount >= 5) {
          if (formError) {
            formError.textContent = "You can only feature up to 5 products. Unfeature another one first.";
            formError.hidden = false;
          }
          return;
        }
      }

      const saveBtn = document.getElementById("productSaveBtn");
      setButtonLoading(saveBtn, true);

      try {
        const data = {
          name,
          description,
          price,
          stock,
          category,
          isFeatured,
          images: currentProductImages,
          imageUrl: currentProductImages[0] || "",
          videoUrl: currentProductVideoUrl || "",
        };

        if (id) {
          await db.collection("products").doc(id).update(data);
          showToast("Product updated.");
        } else {
          await db.collection("products").add({
            ...data,
            sellerUid: currentUid,
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          });
          showToast("Product added.");
        }
        closeProductModal();
      } catch (error) {
        if (formError) {
          formError.textContent = "Couldn't save product. Please try again.";
          formError.hidden = false;
        }
        console.error("save product error:", error);
      } finally {
        setButtonLoading(saveBtn, false);
      }
    });
  }

  if (deleteBtn) {
    deleteBtn.addEventListener("click", async () => {
      if (!editingProductId) return;
      const confirmed = window.confirm("Delete this product? This can't be undone.");
      if (!confirmed) return;

      try {
        await db.collection("products").doc(editingProductId).delete();
        showToast("Product deleted.");
        closeProductModal();
      } catch (error) {
        if (formError) {
          formError.textContent = "Couldn't delete product. Please try again.";
          formError.hidden = false;
        }
        console.error("delete product error:", error);
      }
    });
  }
}

/* =========================================================================
   Orders
   ========================================================================= */

function attachOrdersListener(uid) {
  const unsub = db
    .collection("orders")
    .where("sellerUids", "array-contains", uid)
    .onSnapshot(
      (snapshot) => {
        ordersCache = snapshot.docs
          .map((doc) => ({ id: doc.id, ...doc.data() }))
          .sort((a, b) => {
            const at = a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0;
            const bt = b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0;
            return bt - at;
          });
        renderOrders();
        renderRecentOrders();
        updateDashboardStats();
        updateEarnings();
      },
      (error) => {
        console.error("orders listener error:", error);
      }
    );
  trackUnsub(unsub);
}

function renderRecentOrders() {
  const list = document.getElementById("recentOrdersList");
  if (!list) return;

  const relevant = ordersCache.filter((order) => {
    const items = Array.isArray(order.items) ? order.items : [];
    return items.some((item) => item.sellerUid === currentUid);
  });

  if (relevant.length === 0) {
    list.innerHTML = `<p class="empty-state">No orders yet.</p>`;
    return;
  }

  const recent = relevant.slice(0, 5);

  list.innerHTML = recent
    .map((order) => {
      const items = Array.isArray(order.items) ? order.items : [];
      const myItems = items.filter((item) => item.sellerUid === currentUid);
      const itemSummary = myItems.map((i) => `${escapeHtml(i.name || "Item")} × ${i.qty}`).join(", ");
      const buyerName = (order.address && order.address.name) || "—";

      return `
        <div class="recent-order-row" data-order-id="${escapeHtml(order.id)}">
          <div class="recent-order-main">
            <span class="recent-order-id">Order #${escapeHtml(order.id.slice(0, 8))}</span>
            <span class="recent-order-buyer">${escapeHtml(buyerName)}</span>
            <span class="recent-order-items">${itemSummary}</span>
          </div>
          <div class="recent-order-meta">
            <span class="recent-order-date">${formatDate(order.createdAt)}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

let currentOrderCategoryFilter = null;

function getOrderCategories() {
  const set = new Set();
  productsCache.forEach((p) => {
    if (p.category) set.add(p.category);
  });
  return [...set];
}

function renderOrderCategories() {
  const el = document.getElementById("orderCategoriesScroll");
  if (!el) return;

  const cats = getOrderCategories();
  if (cats.length === 0) {
    el.innerHTML = "";
    el.hidden = true;
    return;
  }
  el.hidden = false;

  el.innerHTML = cats
    .map(
      (c) => `
      <button type="button" class="order-category-chip ${currentOrderCategoryFilter === c ? "active" : ""}" data-category="${escapeHtml(c)}">
        ${escapeHtml(c)}
      </button>`
    )
    .join("");

  el.querySelectorAll(".order-category-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const cat = chip.getAttribute("data-category");
      currentOrderCategoryFilter = currentOrderCategoryFilter === cat ? null : cat;
      renderOrders();
    });
  });
}

function renderOrders() {
  const list = document.getElementById("ordersList");
  const empty = document.getElementById("ordersEmpty");
  if (!list) return;

  renderOrderCategories();

  const productCategoryById = {};
  productsCache.forEach((p) => {
    productCategoryById[p.id] = p.category || "";
  });

  const rows = [];

  ordersCache.forEach((order) => {
    const items = Array.isArray(order.items) ? order.items : [];
    const myItems = items.filter((item) => item.sellerUid === currentUid);
    if (myItems.length === 0) return;

    if (currentOrderCategoryFilter) {
      const hasMatch = myItems.some(
        (item) => productCategoryById[item.productId] === currentOrderCategoryFilter
      );
      if (!hasMatch) return;
    }

    const itemsHtml = myItems
      .map((item) => {
        const originalIndex = items.indexOf(item);
        const status = item.status || "pending";
        let actionsHtml;

        if (status === "pending") {
          actionsHtml = `
            <div class="order-item-actions">
              <button type="button" class="btn btn-sm btn-print-confirm-item" data-order-id="${escapeHtml(order.id)}" data-item-index="${originalIndex}">
                <span class="material-icons-round">print</span> Print &amp; Confirm
              </button>
              <button type="button" class="btn btn-sm btn-cancel-item" data-order-id="${escapeHtml(order.id)}" data-item-index="${originalIndex}">
                <span class="material-icons-round">close</span> Cancel
              </button>
            </div>`;
        } else if (status === "confirmed" || status === "shipped" || status === "delivered") {
          actionsHtml = `<span class="order-status-badge order-status-badge--${escapeHtml(status)}">${escapeHtml(status)}</span>`;
        } else {
          actionsHtml = `<span class="order-status-badge order-status-badge--${escapeHtml(status)}">${escapeHtml(status)}</span>`;
        }

        return `
          <div class="order-item" data-order-id="${escapeHtml(order.id)}" data-item-index="${originalIndex}">
            <img class="order-item-thumb" src="${escapeHtml(item.imageUrl || "https://placehold.co/80x80/eef2ff/6366f1?text=Item")}" alt="${escapeHtml(item.name || "Item")}" loading="lazy" />
            <div class="order-item-details">
              <div class="order-item-name">${escapeHtml(item.name || "Item")}</div>
              <div class="order-item-qty">Qty: ${escapeHtml(item.qty != null ? item.qty : "")}</div>
              <div class="order-item-price">${money(item.price)}</div>
              ${actionsHtml}
            </div>
          </div>
        `;
      })
      .join("");

    const buyerAddr = order.address || {};

    rows.push(`
      <div class="order-card" data-order-id="${escapeHtml(order.id)}">
        <div class="order-card-header">
          <span class="order-id">Order #${escapeHtml(order.id.slice(0, 8))}</span>
          <span class="order-date">${formatDate(order.createdAt)}</span>
        </div>
        <div class="order-buyer-info">
          <div><span class="material-icons-round">person</span> ${escapeHtml(buyerAddr.name || "—")}</div>
          <div><span class="material-icons-round">call</span> ${escapeHtml(buyerAddr.phone || "—")}</div>
          <div><span class="material-icons-round">location_on</span> ${escapeHtml(buyerAddr.address || "")}${buyerAddr.city ? ", " + escapeHtml(buyerAddr.city) : ""}${buyerAddr.postal ? " " + escapeHtml(buyerAddr.postal) : ""}</div>
        </div>
        <div class="order-items">${itemsHtml}</div>
        <div class="order-card-footer">
          <button type="button" class="btn btn-secondary btn-print-invoice" data-order-id="${escapeHtml(order.id)}">
            <span class="material-icons-round">print</span>
            Print Invoice
          </button>
        </div>
      </div>
    `);
  });

  if (rows.length === 0) {
    list.innerHTML = "";
    if (empty) empty.hidden = false;
    return;
  }

  if (empty) empty.hidden = true;
  list.innerHTML = rows.join("");

  list.querySelectorAll(".btn-print-invoice").forEach((btn) => {
    btn.addEventListener("click", () => {
      const orderId = btn.getAttribute("data-order-id");
      const order = ordersCache.find((o) => o.id === orderId);
      if (order) printInvoice(order);
    });
  });

  list.querySelectorAll(".btn-print-confirm-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const orderId = btn.getAttribute("data-order-id");
      const itemIndex = parseInt(btn.getAttribute("data-item-index"), 10);
      const order = ordersCache.find((o) => o.id === orderId);
      if (order) printInvoice(order);
      updateSellerItemStatus(orderId, itemIndex, "confirmed");
    });
  });

  list.querySelectorAll(".btn-cancel-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const orderId = btn.getAttribute("data-order-id");
      const itemIndex = parseInt(btn.getAttribute("data-item-index"), 10);
      openCancelOrderModal(orderId, itemIndex);
    });
  });

  
}

async function updateSellerItemStatus(orderId, itemIndex, newStatus, reason) {
  try {
    let buyerUid = null, itemName = "", productId = null;

    await db.runTransaction(async (tx) => {
      const orderRef = db.collection("orders").doc(orderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) throw new Error("Order no longer exists.");
      const orderData = orderSnap.data();
      const items = [...(orderData.items || [])];
      if (!items[itemIndex]) throw new Error("Item not found.");
      if (items[itemIndex].sellerUid !== currentUid) throw new Error("Not authorized to update this item.");
      const updatedItem = { ...items[itemIndex], status: newStatus };
      if (reason) updatedItem.cancelReason = reason;
      items[itemIndex] = updatedItem;
      tx.update(orderRef, { items });
      buyerUid = orderData.buyerUid;
      itemName = updatedItem.name || "Item";
      productId = updatedItem.productId;
    });

    const toastMsgs = { confirmed: "Order confirmed.", shipped: "Marked as shipped.", delivered: "Marked as delivered.", cancelled: "Order cancelled." };
    showToast(toastMsgs[newStatus] || "Status updated.");

    if (newStatus === "delivered" && buyerUid) {
      await db.collection("notifications").add({
        uid: buyerUid,
        title: "Order Delivered! 📦",
        body: `Your order for "${itemName}" has been delivered. Tap to rate & review it.`,
        type: "review_prompt",
        orderId, productId, itemIndex,
        read: false,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      });
    }
  } catch (error) {
    console.error("update seller item status error:", error);
    showToast("Couldn't update this item. Please try again.");
  }
}

/* ── Cancel Order modal ── */
let cancelModalOrderId = null;
let cancelModalItemIndex = null;

function openCancelOrderModal(orderId, itemIndex) {
  cancelModalOrderId = orderId;
  cancelModalItemIndex = itemIndex;

  const modal = document.getElementById("cancelOrderModal");
  const form = document.getElementById("cancelOrderForm");
  const otherWrap = document.getElementById("cancelReasonOtherWrap");
  const otherText = document.getElementById("cancelReasonOtherText");
  const errorEl = document.getElementById("cancelOrderError");

  if (form) form.reset();
  if (otherWrap) otherWrap.hidden = true;
  if (otherText) otherText.value = "";
  if (errorEl) {
    errorEl.textContent = "";
    errorEl.hidden = true;
  }
  document.querySelectorAll(".cancel-reason-option").forEach((el) => el.classList.remove("is-checked"));

  if (modal) modal.hidden = false;
}

function closeCancelOrderModal() {
  const modal = document.getElementById("cancelOrderModal");
  if (modal) modal.hidden = true;
  cancelModalOrderId = null;
  cancelModalItemIndex = null;
}

function initCancelOrderModal() {
  const modal = document.getElementById("cancelOrderModal");
  const closeBtn = document.getElementById("cancelOrderCloseBtn");
  const backBtn = document.getElementById("cancelOrderBackBtn");
  const form = document.getElementById("cancelOrderForm");
  const otherRadio = document.getElementById("cancelReasonOtherRadio");
  const otherWrap = document.getElementById("cancelReasonOtherWrap");
  const otherText = document.getElementById("cancelReasonOtherText");
  const errorEl = document.getElementById("cancelOrderError");

  if (closeBtn) closeBtn.addEventListener("click", closeCancelOrderModal);
  if (backBtn) backBtn.addEventListener("click", closeCancelOrderModal);
  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeCancelOrderModal();
    });
  }

  document.querySelectorAll('input[name="cancelReason"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      document.querySelectorAll(".cancel-reason-option").forEach((el) => el.classList.remove("is-checked"));
      radio.closest(".cancel-reason-option")?.classList.add("is-checked");
      const isOther = otherRadio && otherRadio.checked;
      if (otherWrap) otherWrap.hidden = !isOther;
      if (isOther && otherText) otherText.focus();
    });
  });

  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (errorEl) {
        errorEl.textContent = "";
        errorEl.hidden = true;
      }

      const selected = form.querySelector('input[name="cancelReason"]:checked');
      if (!selected) {
        if (errorEl) {
          errorEl.textContent = "Please select a reason for cancelling.";
          errorEl.hidden = false;
        }
        return;
      }

      let reason = selected.value;
      if (reason === "other") {
        reason = (otherText && otherText.value.trim()) || "";
        if (!reason) {
          if (errorEl) {
            errorEl.textContent = "Please type a reason for cancelling.";
            errorEl.hidden = false;
          }
          return;
        }
      }

      const confirmBtn = document.getElementById("cancelOrderConfirmBtn");
      setButtonLoading(confirmBtn, true);

      try {
        await updateSellerItemStatus(cancelModalOrderId, cancelModalItemIndex, "cancelled", reason);
        closeCancelOrderModal();
      } finally {
        setButtonLoading(confirmBtn, false);
      }
    });
  }
}



/* =========================================================================
   Invoice printing
   ========================================================================= */

function printInvoice(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  const myItems = items.filter((item) => item.sellerUid === currentUid);
  const buyer = order.address || {};
  const shopName = (currentUserDoc && currentUserDoc.sellerProfile && currentUserDoc.sellerProfile.shopName) || "Shop";
  const sellerPhone = (currentUserDoc && currentUserDoc.sellerProfile && currentUserDoc.sellerProfile.phone) || "—";
  const orderNumber = order.id;
  const shortOrderNumber = orderNumber.slice(0, 8).toUpperCase();

  const itemsRows = myItems
    .map(
      (i) => `
        <tr>
          <td>${escapeHtml(i.name || "Item")}</td>
          <td style="text-align:center">${escapeHtml(String(i.qty != null ? i.qty : ""))}</td>
          <td style="text-align:right">${money(i.price)}</td>
          <td style="text-align:right">${money((Number(i.price) || 0) * (Number(i.qty) || 0))}</td>
        </tr>`
    )
    .join("");

  const total = myItems.reduce((sum, i) => sum + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);

  const invoiceWindow = window.open("", "_blank", "width=800,height=1000");
  if (!invoiceWindow) {
    showToast("Please allow pop-ups to print the invoice.");
    return;
  }

  invoiceWindow.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8" />
      <title>Invoice #${escapeHtml(shortOrderNumber)}</title>
      <link href="https://fonts.googleapis.com/icon?family=Material+Icons+Round" rel="stylesheet" />
      <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js"></script>
      <style>
        * { box-sizing: border-box; }
        body {
          font-family: 'Segoe UI', Arial, sans-serif;
          color: #241E17;
          margin: 0;
          padding: 40px;
          background: #fff;
        }
        .invoice-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          border-bottom: 3px solid #1F3A2E;
          padding-bottom: 18px;
          margin-bottom: 24px;
        }
        .shop-brand { display: flex; align-items: center; gap: 12px; }
        .shop-brand-icon {
          width: 46px; height: 46px; border-radius: 8px;
          background: #1F3A2E; color: #C9962E;
          display: flex; align-items: center; justify-content: center;
          font-size: 24px; font-weight: 800;
        }
        .shop-brand-name { font-size: 22px; font-weight: 800; color: #1F3A2E; }
        .shop-brand-sub { font-size: 12px; color: #7C9081; }
        .invoice-title { text-align: right; }
        .invoice-title h1 { font-size: 26px; margin: 0; color: #1F3A2E; letter-spacing: 1px; }
        .invoice-title p { margin: 4px 0 0; font-size: 12.5px; color: #7C9081; }
        .info-grid { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 28px; }
        .info-block { flex: 1; background: #F4EDE0; border-radius: 10px; padding: 14px 18px; }
        .info-block h4 { margin: 0 0 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #C9962E; }
        .info-block p { margin: 2px 0; font-size: 13.5px; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
        th { background: #1F3A2E; color: #EFE8D8; text-align: left; padding: 10px 12px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; }
        td { padding: 10px 12px; border-bottom: 1px solid #E4D9C2; font-size: 13.5px; }
        .total-row td { font-weight: 800; font-size: 15px; border-top: 2px solid #1F3A2E; border-bottom: none; }
        .barcode-section { text-align: center; margin-top: 32px; padding-top: 20px; border-top: 2px dashed #E4D9C2; }
        .barcode-section p { margin-top: 6px; font-size: 12px; letter-spacing: 2px; color: #7C9081; }
        .footer-note { text-align: center; margin-top: 30px; font-size: 11.5px; color: #7C9081; }
        @media print {
          body { padding: 10px; }
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color-adjust: exact !important;
          }
        }
      </style>
    </head>
    <body>
      <div class="invoice-header">
        <div class="shop-brand">
          <div class="shop-brand-icon">
            <span class="material-icons-round" style="font-size:24px">storefront</span>
          </div>
          <div>
            <div class="shop-brand-name">ShopEarn</div>
            <div class="shop-brand-sub">Sold by ${escapeHtml(shopName)} · ${escapeHtml(sellerPhone)}</div>
          </div>
        </div>
        <div class="invoice-title">
          <h1>INVOICE</h1>
          <p>Order #${escapeHtml(shortOrderNumber)}</p>
          <p>${formatDate(order.createdAt)}</p>
        </div>
      </div>

      <div class="info-grid">
        <div class="info-block">
          <h4>Bill To</h4>
          <p><strong>${escapeHtml(buyer.name || "—")}</strong></p>
          <p>${escapeHtml(buyer.address || "")}${buyer.city ? ", " + escapeHtml(buyer.city) : ""}${buyer.postal ? " " + escapeHtml(buyer.postal) : ""}</p>
          <p>Phone: ${escapeHtml(buyer.phone || "—")}</p>
        </div>
        <div class="info-block">
          <h4>Order Info</h4>
          <p>Order #: ${escapeHtml(shortOrderNumber)}</p>
          <p>Date: ${formatDate(order.createdAt)}</p>
          <p>Payment: ${escapeHtml(order.paymentMethod || "—")}</p>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th style="text-align:center">Qty</th>
            <th style="text-align:right">Price</th>
            <th style="text-align:right">Subtotal</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows}
          <tr class="total-row">
            <td colspan="3" style="text-align:right">Total</td>
            <td style="text-align:right">${money(total)}</td>
          </tr>
        </tbody>
      </table>

      <div class="barcode-section">
        <svg id="orderBarcode"></svg>
        <p>${escapeHtml(orderNumber)}</p>
      </div>

      <div class="footer-note">
        Thank you for shopping with ${escapeHtml(shopName)} · Powered by ShopEarn
      </div>

      <script>
        window.onload = function () {
          try {
            JsBarcode("#orderBarcode", ${JSON.stringify(orderNumber)}, {
              format: "CODE128",
              width: 2,
              height: 50,
              displayValue: false,
              margin: 0
            });
          } catch (e) {}
          setTimeout(function () { window.print(); }, 300);
        };
      </script>
    </body>
    </html>
  `);
  invoiceWindow.document.close();
}

/* =========================================================================
   Earnings
   ========================================================================= */

function attachPayoutsListener(uid) {
  const unsub = db
    .collection("withdrawalRequests")
    .where("sellerUid", "==", uid)
    .onSnapshot(
      (snapshot) => {
        payoutsCache = snapshot.docs
          .map((doc) => ({ id: doc.id, ...doc.data() }))
          .sort((a, b) => {
            const at = a.requestedAt && a.requestedAt.toMillis ? a.requestedAt.toMillis() : 0;
            const bt = b.requestedAt && b.requestedAt.toMillis ? b.requestedAt.toMillis() : 0;
            return bt - at;
          });
        renderPayoutHistory();
        updateEarnings();
      },
      (error) => {
        console.error("payouts listener error:", error);
      }
    );
  trackUnsub(unsub);
}

function computeTotalSales() {
  let total = 0;
  ordersCache.forEach((order) => {
    const items = Array.isArray(order.items) ? order.items : [];
    items.forEach((item) => {
      if (item.sellerUid === currentUid && item.status === "delivered") {
        total += (Number(item.price) || 0) * (Number(item.qty) || 0);
      }
    });
  });
  return total;
}

function computePaidOut() {
  return payoutsCache
    .filter((p) => p.status === "paid")
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
}

function computePendingPayouts() {
  return payoutsCache
    .filter((p) => p.status === "requested" || p.status === "processing")
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
}

function computeAvailableBalance() {
  const totalSales = computeTotalSales();
  const paidOut = computePaidOut();
  const pending = computePendingPayouts();
  const available = totalSales - paidOut - pending;
  return available > 0 ? available : 0;
}

function updateEarnings() {
  const totalSales = computeTotalSales();
  const paidOut = computePaidOut();
  const available = computeAvailableBalance();

  setStatValue("earningsTotalSales", money(totalSales));
  setStatValue("alreadyPaidOut", money(paidOut));
  setStatValue("availableBalance", money(available));

  const payoutBtn = document.getElementById("requestPayoutBtn");
  if (payoutBtn) {
    payoutBtn.disabled = available <= 0;
  }
}

function renderPayoutHistory() {
  const list = document.getElementById("payoutHistoryList");
  if (!list) return;

  if (payoutsCache.length === 0) {
    list.innerHTML = `<p class="empty-state">No payout requests yet.</p>`;
    return;
  }

  list.innerHTML = payoutsCache
    .map((payout) => {
      return `
        <div class="payout-row">
          <div class="payout-amount">${money(payout.amount)}</div>
          <div class="payout-status payout-status--${escapeHtml(payout.status || "")}">${escapeHtml(
        payout.status || ""
      )}</div>
          <div class="payout-date">${formatDate(payout.requestedAt)}</div>
        </div>
      `;
    })
    .join("");
}

function initPayoutButton() {
  const btn = document.getElementById("requestPayoutBtn");
  if (!btn) return;

  btn.addEventListener("click", async () => {
    const available = computeAvailableBalance();
    if (available <= 0) return;

    btn.disabled = true;

    try {
      await db.collection("withdrawalRequests").add({
        sellerUid: currentUid,
        amount: available,
        status: "requested",
        requestedAt: firebase.firestore.FieldValue.serverTimestamp(),
      });
      showToast(`Payout request for ${money(available)} submitted.`);
    } catch (error) {
      console.error("request payout error:", error);
      showToast("Couldn't request payout. Please try again.");
    } finally {
      updateEarnings();
    }
  });
}

/* =========================================================================
   Dashboard stats
   ========================================================================= */

function updateDashboardStats() {
  setStatValue("productsListed", productsCache.length);

  let openOrders = 0;
  ordersCache.forEach((order) => {
    const items = Array.isArray(order.items) ? order.items : [];
    items.forEach((item) => {
      if (item.sellerUid === currentUid && item.status !== "delivered") {
        openOrders += 1;
      }
    });
  });
  setStatValue("openOrders", openOrders);
  setStatValue("totalSales", money(computeTotalSales()));
  setStatValue("pendingPayout", money(computePendingPayouts()));
}

/* =========================================================================
   Profile
   ========================================================================= */

function populateProfileForm() {
  if (!currentUserDoc) return;
  const profile = currentUserDoc.sellerProfile || {};

  const shopNameInput = document.getElementById("profileShopName");
  const phoneInput = document.getElementById("profilePhone");
  const emailInput = document.getElementById("profileEmail");
  const verificationInput = document.getElementById("profileVerificationStatus");

  if (shopNameInput) shopNameInput.value = profile.shopName || "";
  if (phoneInput) phoneInput.value = profile.phone || "";
  if (emailInput) emailInput.value = currentUserDoc.email || "";
  if (verificationInput) {
    verificationInput.value = profile.verified ? "Verified" : "Not verified";
  }

  }

function initProfileForm() {
  const form = document.getElementById("profileForm");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUid || !currentUserDoc) return;

    const shopName = document.getElementById("profileShopName").value.trim();
    const phone = document.getElementById("profilePhone").value.trim();
    const existingVerified =
      currentUserDoc.sellerProfile && currentUserDoc.sellerProfile.verified
        ? currentUserDoc.sellerProfile.verified
        : false;

    try {
      await db.collection("users").doc(currentUid).update({
        sellerProfile: {
          shopName,
          phone,
          verified: existingVerified,
        },
      });

      currentUserDoc.sellerProfile = {
        shopName,
        phone,
        verified: existingVerified,
      };

      populateSellerHeader(currentUserDoc.sellerProfile);
      populateProfileForm();
      showToast("Profile updated.");
    } catch (error) {
      console.error("update profile error:", error);
      showToast("Couldn't update profile. Please try again.");
    }
  });
}

/* =========================================================================
   Store Decor
   ========================================================================= */

function renderThemeGrid() {
  const grid = document.getElementById("themeGrid");
  if (!grid) return;

  grid.innerHTML = STORE_THEMES.map((theme) => {
    const isActive = storeSettings.theme === theme.id;
    const swatches = theme.preview
      .map((c) => `<span class="theme-swatch" style="background:${c}"></span>`)
      .join("");
    return `
      <div class="theme-card ${isActive ? "theme-card--active" : ""}" data-theme-id="${theme.id}">
        <div class="theme-card-swatches">${swatches}</div>
        <div class="theme-card-name">${escapeHtml(theme.name)}</div>
        <div class="theme-card-desc">${escapeHtml(theme.description)}</div>
        ${isActive ? '<div class="theme-card-badge"><span class="material-icons-round">check_circle</span> Selected</div>' : ""}
      </div>
    `;
  }).join("");

  grid.querySelectorAll(".theme-card").forEach((card) => {
    card.addEventListener("click", () => {
      storeSettings.theme = card.getAttribute("data-theme-id");
      renderThemeGrid();
    });
  });
}

function renderDesignEditor() {
  const logoImg = document.getElementById("logoPreviewImg");
  const coverImg = document.getElementById("coverPreviewImg");

  if (logoImg) {
    if (storeSettings.logoUrl) {
      logoImg.src = storeSettings.logoUrl;
      logoImg.hidden = false;
    } else {
      logoImg.hidden = true;
    }
  }
  if (coverImg) {
    if (storeSettings.coverUrl) {
      coverImg.src = storeSettings.coverUrl;
      coverImg.hidden = false;
    } else {
      coverImg.hidden = true;
    }
  }
  renderFeaturedSlots();
}

function renderFeaturedSlots() {
  const grid = document.getElementById("featuredSlotsGrid");
  if (!grid) return;
  if (!storeSettings.featuredProductIds) storeSettings.featuredProductIds = [null, null, null, null, null];

  grid.innerHTML = storeSettings.featuredProductIds.slice(0, 5).map((productId, idx) => {
    const product = productId ? productsCache.find((p) => p.id === productId) : null;

    if (product) {
      return `
        <div class="featured-slot featured-slot--filled">
          <img class="featured-slot-img" src="${escapeHtml(product.imageUrl || "")}" alt="${escapeHtml(product.name || "")}" />
          <div class="featured-slot-name">${escapeHtml(product.name || "Product")}</div>
          <div class="featured-slot-price">${money(product.price)}</div>
          <button type="button" class="featured-slot-remove-btn" data-slot-index="${idx}" title="Remove">
            <span class="material-icons-round">close</span>
          </button>
        </div>`;
    }
    return `
      <div class="featured-slot">
        <button type="button" class="featured-slot-empty" data-slot-index="${idx}">
          <span class="material-icons-round">add</span>
        </button>
      </div>`;
  }).join("");

  grid.querySelectorAll(".featured-slot-empty").forEach((btn) => {
    btn.addEventListener("click", () => openFeaturedPicker(parseInt(btn.getAttribute("data-slot-index"), 10)));
  });
  grid.querySelectorAll(".featured-slot-remove-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.getAttribute("data-slot-index"), 10);
      storeSettings.featuredProductIds[idx] = null;
      renderFeaturedSlots();
    });
  });
}

function openFeaturedPicker(slotIndex) {
  const modal = document.getElementById("featuredPickerModal");
  const list = document.getElementById("featuredPickerList");
  if (!modal || !list) return;

  const alreadyUsed = storeSettings.featuredProductIds.filter(Boolean);

  if (productsCache.length === 0) {
    list.innerHTML = `<p class="empty-state">You don't have any products yet. Add products first.</p>`;
  } else {
    list.innerHTML = productsCache.map((p) => {
      const usedElsewhere = alreadyUsed.includes(p.id) && storeSettings.featuredProductIds[slotIndex] !== p.id;
      return `
        <button type="button" class="featured-picker-item ${usedElsewhere ? "featured-picker-item--disabled" : ""}" data-product-id="${escapeHtml(p.id)}" ${usedElsewhere ? "disabled" : ""}>
          <img class="featured-picker-item-img" src="${escapeHtml(p.imageUrl || "")}" alt="" />
          <div class="featured-picker-item-info">
            <div class="featured-picker-item-name">${escapeHtml(p.name || "Untitled")}</div>
            <div class="featured-picker-item-meta">${escapeHtml(p.category || "")} · ${money(p.price)}</div>
          </div>
          ${usedElsewhere ? '<span class="featured-picker-item-tag">Already featured</span>' : ""}
        </button>`;
    }).join("");
  }

  list.querySelectorAll(".featured-picker-item:not([disabled])").forEach((btn) => {
    btn.addEventListener("click", () => {
      storeSettings.featuredProductIds[slotIndex] = btn.getAttribute("data-product-id");
      closeFeaturedPicker();
      renderFeaturedSlots();
    });
  });

  modal.hidden = false;
}

function closeFeaturedPicker() {
  const modal = document.getElementById("featuredPickerModal");
  if (modal) modal.hidden = true;
}

function updateFeaturedCheckboxState() {
  const checkbox = document.getElementById("productFeatured");
  const note = document.getElementById("productFeaturedNote");
  if (!checkbox) return;
  const currentlyFeaturedCount = productsCache.filter((p) => p.isFeatured && p.id !== editingProductId).length;
  const atCap = currentlyFeaturedCount >= 5;
  if (atCap && !checkbox.checked) {
    checkbox.disabled = true;
    if (note) note.textContent = "You already have 5 featured products. Unfeature one to add another.";
  } else {
    checkbox.disabled = false;
    if (note) note.textContent = "Featured products can also be highlighted on your shop page (max 5).";
  }
}

function renderBannerList() {
  const list = document.getElementById("bannerList");
  const empty = document.getElementById("bannerEmpty");
  if (!list) return;

  if (!storeSettings.banners || storeSettings.banners.length === 0) {
    list.innerHTML = "";
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;

  list.innerHTML = storeSettings.banners
    .map(
      (url, index) => `
      <div class="banner-item">
        <img src="${escapeHtml(url)}" alt="Banner ${index + 1}" />
        <button type="button" class="banner-remove-btn" data-index="${index}" title="Remove banner">
          <span class="material-icons-round">delete</span>
        </button>
      </div>`
    )
    .join("");

  list.querySelectorAll(".banner-remove-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.getAttribute("data-index"), 10);
      storeSettings.banners.splice(idx, 1);
      renderBannerList();
    });
  });
}

function initDecorSection() {
  const bannerInput = document.getElementById("bannerFileInput");
  const saveBtn = document.getElementById("saveDecorBtn");

  const logoPlusBtn = document.getElementById("logoPlusBtn");
  const logoFileInput = document.getElementById("logoFileInput");
  const coverPlusBtn = document.getElementById("coverPlusBtn");
  const coverFileInput = document.getElementById("coverFileInput");
  const featuredPickerCloseBtn = document.getElementById("featuredPickerCloseBtn");
  const featuredPickerModal = document.getElementById("featuredPickerModal");

  if (logoPlusBtn && logoFileInput) {
    logoPlusBtn.addEventListener("click", () => logoFileInput.click());
    logoFileInput.addEventListener("change", async () => {
      const file = logoFileInput.files && logoFileInput.files[0];
      if (!file) return;
      try {
        showToast("Uploading logo...");
        storeSettings.logoUrl = await uploadToCloudinary(file);
        renderDesignEditor();
        showToast("Logo uploaded.");
      } catch (error) {
        console.error("logo upload error:", error);
        showToast("Couldn't upload logo. Please try again.");
      } finally {
        logoFileInput.value = "";
      }
    });
  }

  if (coverPlusBtn && coverFileInput) {
    coverPlusBtn.addEventListener("click", () => coverFileInput.click());
    coverFileInput.addEventListener("change", async () => {
      const file = coverFileInput.files && coverFileInput.files[0];
      if (!file) return;
      try {
        showToast("Uploading cover banner...");
        storeSettings.coverUrl = await uploadToCloudinary(file);
        renderDesignEditor();
        showToast("Cover banner uploaded.");
      } catch (error) {
        console.error("cover upload error:", error);
        showToast("Couldn't upload cover banner. Please try again.");
      } finally {
        coverFileInput.value = "";
      }
    });
  }

  if (featuredPickerCloseBtn) featuredPickerCloseBtn.addEventListener("click", closeFeaturedPicker);
  if (featuredPickerModal) {
    featuredPickerModal.addEventListener("click", (e) => {
      if (e.target === featuredPickerModal) closeFeaturedPicker();
    });
  }

  if (bannerInput) {
    bannerInput.addEventListener("change", async () => {
      const file = bannerInput.files && bannerInput.files[0];
      if (!file) return;

      if (!storeSettings.banners) storeSettings.banners = [];
      if (storeSettings.banners.length >= 5) {
        showToast("You can upload up to 5 banners.");
        bannerInput.value = "";
        return;
      }

      try {
        showToast("Uploading banner...");
        const url = await uploadToCloudinary(file);
        storeSettings.banners.push(url);
        renderBannerList();
        showToast("Banner uploaded.");
      } catch (error) {
        console.error("banner upload error:", error);
        showToast("Couldn't upload banner. Please try again.");
      } finally {
        bannerInput.value = "";
      }
    });
  }

  if (saveBtn) {
    saveBtn.addEventListener("click", async () => {
      if (!currentUid) return;
      saveBtn.disabled = true;
      try {
        await db.collection("users").doc(currentUid).update({ storeSettings });
        if (currentUserDoc) currentUserDoc.storeSettings = storeSettings;
        showToast("Store decor saved!");
      } catch (error) {
        console.error("save store decor error:", error);
        showToast("Couldn't save store decor. Please try again.");
      } finally {
        saveBtn.disabled = false;
      }
    });
  }
}

/* =========================================================================
   Store Preview
   ========================================================================= */

// Buyer app (index.html) ka path — agar seller.html alag folder mein hai
// (jaise /seller/seller.html) to yahan "../index.html" karein.
const BUYER_APP_URL = "../demo Copy/index.html";

function renderStorePreview() {
  const frame = document.getElementById("storePreviewFrame");
  if (!frame || !currentUid) return;

  frame.innerHTML = `
    <iframe
      src="${encodeURI(BUYER_APP_URL)}?previewStore=${encodeURIComponent(currentUid)}"
      title="Live store preview"
      style="width:100%;height:900px;border:0;display:block;border-radius:var(--radius-md);"
      loading="lazy">
    </iframe>`;
}

/* =========================================================================
   Attach / detach all Firestore listeners for the signed-in seller
   ========================================================================= */

function attachAllListeners(uid) {
  attachProductsListener(uid);
  attachOrdersListener(uid);
  attachPayoutsListener(uid);
  attachReviewsListener(uid);
  attachQuestionsListener(uid);
  attachNotificationsListener(uid);
  loadCategorySuggestions();
}

/* ── Reviews ── */
let reviewsCache = [];

function attachReviewsListener(uid) {
  const unsub = db.collection("reviews").where("sellerUid", "==", uid).onSnapshot(
    (snapshot) => {
      reviewsCache = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      renderSellerReviews();
      updateReviewStats();
    },
    (error) => console.error("reviews listener error:", error)
  );
  trackUnsub(unsub);
}

function starsHTML(rating, size = 15) {
  const r = Math.round(Number(rating) || 0);
  let html = "";
  for (let i = 1; i <= 5; i++) {
    html += `<span class="material-icons-round star-icon ${i <= r ? "star-filled" : "star-empty"}" style="font-size:${size}px">star</span>`;
  }
  return html;
}

function updateReviewStats() {
  const countEl = document.getElementById("sellerReviewCountValue");
  const avgEl = document.getElementById("sellerAvgRatingValue");
  if (countEl) countEl.textContent = reviewsCache.length;
  if (avgEl) {
    const avg = reviewsCache.length ? reviewsCache.reduce((s, r) => s + (Number(r.rating) || 0), 0) / reviewsCache.length : 0;
    avgEl.textContent = reviewsCache.length ? avg.toFixed(1) : "—";
  }
}

function renderSellerReviews() {
  const list = document.getElementById("sellerReviewsList");
  const empty = document.getElementById("sellerReviewsEmpty");
  if (!list) return;
  if (reviewsCache.length === 0) { list.innerHTML = ""; if (empty) empty.hidden = false; return; }
  if (empty) empty.hidden = true;

  list.innerHTML = reviewsCache.map((r) => {
    const product = productsCache.find((p) => p.id === r.productId);
    const imagesHtml = (r.images || []).map((url) => `<img src="${escapeHtml(url)}" class="review-photo" alt="Review photo" />`).join("");
    return `
      <div class="seller-review-card">
        <div class="seller-review-head">
          <div class="seller-review-product">
            <img src="${escapeHtml((product && product.imageUrl) || "")}" onerror="this.style.display='none'" />
            <span>${escapeHtml((product && product.name) || "Product")}</span>
          </div>
          <div class="seller-review-stars">${starsHTML(r.rating)}</div>
        </div>
        <div class="seller-review-body">
          <strong>${escapeHtml(r.buyerName || "Buyer")}</strong>
          <p>${escapeHtml(r.comment || "")}</p>
          ${imagesHtml ? `<div class="review-photos-row">${imagesHtml}</div>` : ""}
        </div>
        <div class="seller-review-date">${formatDate(r.createdAt)}</div>
      </div>`;
  }).join("");
}

/* ── Questions ── */
let questionsCache = [];

function attachQuestionsListener(uid) {
  const unsub = db.collection("questions").where("sellerUid", "==", uid).onSnapshot(
    (snapshot) => {
      questionsCache = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      renderSellerQuestions();
      const pendingEl = document.getElementById("sellerPendingQuestionsValue");
      if (pendingEl) pendingEl.textContent = questionsCache.filter((q) => q.status !== "answered").length;
    },
    (error) => console.error("questions listener error:", error)
  );
  trackUnsub(unsub);
}

function renderSellerQuestions() {
  const list = document.getElementById("sellerQuestionsList");
  const empty = document.getElementById("sellerQuestionsEmpty");
  if (!list) return;
  if (questionsCache.length === 0) { list.innerHTML = ""; if (empty) empty.hidden = false; return; }
  if (empty) empty.hidden = true;

  list.innerHTML = questionsCache.map((q) => {
    const product = productsCache.find((p) => p.id === q.productId);
    const answered = q.status === "answered";
    return `
      <div class="seller-question-card ${answered ? "is-answered" : "is-pending"}">
        <div class="seller-question-product">
          <img src="${escapeHtml((product && product.imageUrl) || "")}" onerror="this.style.display='none'" />
          <span>${escapeHtml((product && product.name) || "Product")}</span>
        </div>
        <div class="seller-question-body">
          <strong>${escapeHtml(q.buyerName || "Buyer")} asked:</strong>
          <p>${escapeHtml(q.question || "")}</p>
        </div>
        ${answered
          ? `<div class="seller-answer-block"><span class="seller-answer-tag">Your answer</span><p>${escapeHtml(q.answer || "")}</p></div>`
          : `<div class="seller-answer-form">
               <textarea rows="2" placeholder="Type your answer…" data-question-id="${escapeHtml(q.id)}"></textarea>
               <button type="button" class="btn btn-sm btn-primary-sm btn-answer-question" data-question-id="${escapeHtml(q.id)}">
                 <span class="material-icons-round" style="font-size:15px">send</span> Answer
               </button>
             </div>`}
      </div>`;
  }).join("");

  list.querySelectorAll(".btn-answer-question").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const qid = btn.getAttribute("data-question-id");
      const textarea = list.querySelector(`textarea[data-question-id="${qid}"]`);
      const answer = textarea ? textarea.value.trim() : "";
      if (!answer) return showToast("Please type an answer first.");
      btn.disabled = true;
      try {
        await db.collection("questions").doc(qid).update({
          answer, status: "answered", answeredAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        const q = questionsCache.find((x) => x.id === qid);
        if (q && q.buyerUid) {
          await db.collection("notifications").add({
            uid: q.buyerUid,
            title: "Your question was answered!",
            body: `The seller replied to your question about a product.`,
            type: "question_answered",
            productId: q.productId,
            read: false,
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          });
        }
        showToast("Answer submitted.");
      } catch (error) {
        console.error("answer question error:", error);
        showToast("Couldn't submit answer. Please try again.");
        btn.disabled = false;
      }
    });
  });
}

function initReviewsTabs() {
  const tabBtns = document.querySelectorAll("[data-reviews-tab]");
  tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const tab = btn.getAttribute("data-reviews-tab");
      document.getElementById("reviewsTabPanel").hidden = tab !== "reviews";
      document.getElementById("questionsTabPanel").hidden = tab !== "questions";
    });
  });
}

/* ── Notification bell ── */
let sellerNotifsCache = [];

function attachNotificationsListener(uid) {
  const unsub = db.collection("notifications").where("uid", "==", uid).onSnapshot(
    (snapshot) => {
      sellerNotifsCache = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))
        .slice(0, 30);
      renderNotifBell();
    },
    (error) => console.error("notifications listener error:", error)
  );
  trackUnsub(unsub);
}

function renderNotifBell() {
  const badge = document.getElementById("notifBellBadge");
  const list = document.getElementById("notifDropdownList");
  if (!badge || !list) return;

  const unreadCount = sellerNotifsCache.filter((n) => !n.read).length;
  badge.textContent = unreadCount;
  badge.hidden = unreadCount === 0;

  list.innerHTML = sellerNotifsCache.length
    ? sellerNotifsCache.map((n) => `
        <div class="notif-item ${n.read ? "" : "is-unread"}" data-notif-id="${escapeHtml(n.id)}" data-type="${escapeHtml(n.type || "")}">
          <span class="material-icons-round notif-item-icon">${n.read ? "notifications_none" : "notifications_active"}</span>
          <div class="notif-item-body">
            <strong>${escapeHtml(n.title || "")}</strong>
            <p>${escapeHtml(n.body || "")}</p>
            <small>${formatDate(n.createdAt)}</small>
          </div>
        </div>`).join("")
    : `<div class="notif-empty">No notifications yet.</div>`;

  list.querySelectorAll(".notif-item").forEach((el) => {
    el.addEventListener("click", async () => {
      const notifId = el.getAttribute("data-notif-id");
      const type = el.getAttribute("data-type");
      try { await db.collection("notifications").doc(notifId).update({ read: true }); } catch (e) {}

      const dropdown = document.getElementById("notifDropdown");
      if (dropdown) dropdown.hidden = true;

      if (type === "new_order" || type === "order_cancelled") {
        goToSection("orders");
      } else if (type === "commission_earned") {
        goToSection("earnings");
      }
    });
  });
}

function initNotifBell() {
  const btn = document.getElementById("notifBellBtn");
  const dropdown = document.getElementById("notifDropdown");
  if (!btn || !dropdown) return;
  btn.addEventListener("click", (e) => { e.stopPropagation(); dropdown.hidden = !dropdown.hidden; });
  document.addEventListener("click", (e) => {
    if (!dropdown.hidden && !dropdown.contains(e.target) && e.target !== btn) dropdown.hidden = true;
  });
}

async function loadCategorySuggestions() {
  const datalist = document.getElementById("categoryList");
  if (!datalist) return;
  try {
    const snap = await db.collection("products").get();
    const set = new Set();
    snap.docs.forEach((doc) => {
      const cat = doc.data().category;
      if (cat) set.add(cat);
    });
    datalist.innerHTML = [...set]
      .map((c) => `<option value="${escapeHtml(c)}"></option>`)
      .join("");
  } catch (error) {
    console.error("load category suggestions error:", error);
  }
}

/* =========================================================================
   Init
   ========================================================================= */


function initButtonRipples() {
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".btn");
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const ripple = document.createElement("span");
    ripple.className = "btn-ripple";
    ripple.style.width = ripple.style.height = size + "px";
    ripple.style.left = (e.clientX - rect.left - size / 2) + "px";
    ripple.style.top = (e.clientY - rect.top - size / 2) + "px";
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 650);
  });
}

function init() {
  initAuthViewToggle();
  initLoginForm();
  initRegisterForm();
  initLogout();
  initPendingLogout();
  initPasswordToggles();
  initForgotPassword();
  initNavigation();
  initProductModal();
  initPayoutButton();
  initProfileForm();
  initDecorSection();
  initCancelOrderModal();
  initReviewsTabs();
  initNotifBell();
  initDashboardShortcuts();
  initButtonRipples();
  initAuthStateListener();
}

document.addEventListener("DOMContentLoaded", init);