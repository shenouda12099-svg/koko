const STORAGE_KEY = "kero-system-v2";
const SESSION_KEY = "kero-session-v1";
const THEME_KEY = "kero-theme-v1";
const SIDEBAR_COLLAPSED_KEY = "kero-sidebar-collapsed-v1";
const IDLE_WARNING_AFTER_MS = 60 * 1000;
const IDLE_COUNTDOWN_SECONDS = 60;
let channel = null;
try {
  if ("BroadcastChannel" in window) {
    channel = new BroadcastChannel("kero-local-sync");
  }
} catch {
  channel = null;
}

const app = {
  state: loadState(),
  temp: { sales: [], invoices: [], salesReturns: [], invoiceReturns: [], fawry: [] },
  currentUser: null,
  inventoryViewWarehouseId: null,
  chart: null,
  idle: { warn: null, logout: null, tick: null, remaining: IDLE_COUNTDOWN_SECONDS },
  scanner: { stream: null, raf: null, detector: null, sectionId: null, lastScanAt: 0 },
  backupDirHandle: null,
};
const smartSuggestPanels = {};
const ENABLE_SMART_SUGGEST = true;

const navItems = [
  ["dashboard", "لوحة التحكم"],
  ["inventory", "إدارة المخزون"],
  ["sales", "المبيعات اليومية"],
  ["invoices", "الفواتير"],
  ["salesReturns", "مرتجع المبيعات"],
  ["invoiceReturns", "مرتجع الفواتير"],
  ["fawry", "مبيعات فوري"],
  ["records", "السجلات"],
  ["reports", "التقارير"],
  ["customers", "إدارة العملاء"],
  ["warehouses", "إدارة المخازن"],
  ["sync", "ربط الأجهزة"],
  ["settings", "الإعدادات"],
  ["users", "إدارة المستخدمين"],
];

const recordTypes = [
  ["sales", "سجل المبيعات اليومية"],
  ["invoices", "سجل الفواتير"],
  ["archivedInvoices", "أرشيف الفواتير"],
  ["salesReturns", "سجل مرتجع المبيعات"],
  ["invoiceReturns", "سجل مرتجع الفواتير"],
  ["fawrySales", "سجل مبيعات فوري"],
  ["deferredSales", "سجل المؤجل"],
];

init();

function init() {
  applyTheme(localStorage.getItem(THEME_KEY) || "light");
  applySidebarCollapsed(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1");
  bindAuth();
  bindTopbar();
  bindInventory();
  bindCustomers();
  bindWarehouses();
  bindRecords();
  bindReports();
  bindSettings();
  bindUsersManagement();
  bindSync();
  bindSidebarToggle();
  disableNativeProductDatalists();
  bindLogoutOnClose();
  buildNav();
  mountTx("sales", "مبيعات يومية", { effect: -1, target: "sales", archive: false, fawry: false });
  mountTx("invoices", "الفواتير", { effect: -1, target: "invoices", archive: true, fawry: false });
  mountTx("salesReturns", "مرتجع المبيعات", { effect: 1, target: "salesReturns", archive: false, fawry: false });
  mountTx("invoiceReturns", "مرتجع الفواتير", { effect: 1, target: "invoiceReturns", archive: false, fawry: false });
  // Fawry sales are not linked to stock quantities.
  mountTx("fawry", "مبيعات فوري", { effect: 0, target: "fawrySales", archive: false, fawry: true });
  applyFieldLabels();
  setupModals();
  setupIdle();
  renderAll();
  startClock();
  renderBuildStamp();
  autoLogin();
}

function disableNativeProductDatalists() {
  const ids = ["productName", "quickProductName", "inventorySearch", "salesBarcode", "invoicesBarcode", "salesReturnsBarcode", "invoiceReturnsBarcode", "fawryBarcode"];
  ids.forEach((idv) => {
    const el = $(idv);
    if (el && el.hasAttribute("list")) el.removeAttribute("list");
  });
}

function defaults() {
  const w1 = id("wh");
  const w2 = id("wh");
  return {
    users: [
      { id: "u-admin", username: "1234", password: "1234", role: "manager" },
      { id: "u-sales", username: "sales", password: "1234", role: "sales" },
      { id: "u-acc", username: "account", password: "1234", role: "accountant" },
    ],
    settings: {
      orgName: "نظام كيرو للأدوات الصحية",
      orgPhone: "01000000000",
      orgAddress: "",
      logoBase64: "",
      invoiceBgBase64: "",
      defaultInvoiceStyle: "classic",
      backupDirName: "",
    },
    warehouses: [
      { id: w1, name: "المعرض" },
      { id: w2, name: "فرع رئيسي" },
    ],
    products: [
      { id: id("prd"), name: "خلط مياه 1/2", barcode: "1002003001", qty: 40, salePrice: 260, costPrice: 195, warehouseId: w1 },
      { id: id("prd"), name: "صمام مياه", barcode: "1002003002", qty: 80, salePrice: 95, costPrice: 70, warehouseId: w1 },
      { id: id("prd"), name: "صمام مياه 40 مم", barcode: "1002003003", qty: 60, salePrice: 55, costPrice: 38, warehouseId: w2 },
    ],
    customers: [
      { id: id("cus"), name: "أحمد محمد", phone: "01111111111", address: "القاهرة", debt: 0, ledger: [] },
      { id: id("cus"), name: "شركة الديار", phone: "01222222222", address: "الجيزة", debt: 250, ledger: [] },
    ],
    sales: [],
    invoices: [],
    archivedInvoices: [],
    salesReturns: [],
    invoiceReturns: [],
    fawrySales: [],
    invoiceCounter: 0,
    salesCounter: 0,
    deferredSales: [],
    transfers: [],
    printLogs: [],
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults();
    const merged = { ...defaults(), ...JSON.parse(raw) };
    if (Array.isArray(merged.warehouses)) {
      merged.warehouses = merged.warehouses.map((w, idx) => {
        if (idx === 0 && w.name === "فرع رئيسي") return { ...w, name: "المعرض" };
        return w;
      });
    }
    merged.users = sanitizeUsers(merged.users);
    if (merged.users.length === 0) merged.users = [defaultAdminUser()];
    if (!merged.users.some((u) => u.role === "manager")) merged.users.unshift(defaultAdminUser());
    const existingMaxInvoice = Math.max(
      0,
      ...[...(merged.invoices || []), ...(merged.archivedInvoices || [])]
        .map((x) => Number(x.invoiceNumber || 0))
        .filter((n) => Number.isFinite(n))
    );
    merged.invoiceCounter = Math.max(Number(merged.invoiceCounter || 0), existingMaxInvoice);
    const existingMaxSales = Math.max(
      0,
      ...(merged.sales || [])
        .map((x) => Number(x.salesNumber || 0))
        .filter((n) => Number.isFinite(n))
    );
    merged.salesCounter = Math.max(Number(merged.salesCounter || 0), existingMaxSales);
    return merged;
  } catch {
    return defaults();
  }
}

function saveState({ broadcast = true } = {}) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(app.state));
  if (broadcast && channel) channel.postMessage({ type: "state-updated", at: Date.now() });
  renderAll();
}

function bindAuth() {
  $("loginForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const u = normalizeDigits($("loginUsername").value.trim());
    const p = normalizeDigits($("loginPassword").value.trim());
    if (!u || !p) return alert("أدخل اسم المستخدم وكلمة المرور");
    let user = app.state.users.find(
      (x) =>
        normalizeDigits(String(x.username || "").trim()) === u &&
        normalizeDigits(String(x.password || "").trim()) === p
    );
    if (!user) return alert("بيانات الدخول غير صحيحة");
    app.currentUser = user;
    localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: user.id, at: Date.now() }));
    openDashboard();
  });
  $("logoutBtn").addEventListener("click", forceLogout);
}

function autoLogin() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (!s) return;
    const user = app.state.users.find((u) => u.id === s.userId);
    if (user) {
      app.currentUser = user;
      openDashboard();
    }
  } catch {}
}

function openDashboard() {
  buildNav();
  renderCurrentUserBadge();
  renderKpis();
  $("loginScreen").classList.add("hidden");
  $("dashboardScreen").classList.remove("hidden");
  if (!canAccessSection(getCurrentRole(), "dashboard")) showSection("sales", "المبيعات اليومية");
  restartIdle();
}

function forceLogout() {
  localStorage.removeItem(SESSION_KEY);
  app.currentUser = null;
  closeScanner();
  if ($("loginUsername")) $("loginUsername").value = "";
  if ($("loginPassword")) $("loginPassword").value = "";
  $("dashboardScreen").classList.add("hidden");
  $("loginScreen").classList.remove("hidden");
  hide("idleModal");
}

function bindTopbar() {
  $("themeToggle").addEventListener("click", () => applyTheme(document.body.classList.contains("dark") ? "light" : "dark"));
  $("exportBtn").addEventListener("click", exportJson);
  $("importInput").addEventListener("change", importJson);
}

function bindLogoutOnClose() {
  window.addEventListener("beforeunload", () => {
    localStorage.removeItem(SESSION_KEY);
  });
}

function bindSidebarToggle() {
  if (!$("sidebarToggle")) return;
  $("sidebarToggle").addEventListener("click", () => {
    const collapsed = $("dashboardScreen").classList.contains("sidebar-collapsed");
    applySidebarCollapsed(!collapsed);
  });

  if ($("mobileMenuBtn")) {
    $("mobileMenuBtn").addEventListener("click", () => {
      document.querySelector(".sidebar").classList.toggle("active");
      document.getElementById("sidebarOverlay").classList.toggle("active");
    });
  }

  if ($("sidebarOverlay")) {
    $("sidebarOverlay").addEventListener("click", () => {
      document.querySelector(".sidebar").classList.remove("active");
      document.getElementById("sidebarOverlay").classList.remove("active");
    });
  }
}

function applySidebarCollapsed(collapsed) {
  if (!$("dashboardScreen")) return;
  $("dashboardScreen").classList.toggle("sidebar-collapsed", collapsed);
  if ($("sidebarToggle")) {
    $("sidebarToggle").textContent = collapsed ? "▶" : "◀";
  }
  localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
}

function applyTheme(mode) {
  document.body.classList.toggle("dark", mode === "dark");
  localStorage.setItem(THEME_KEY, mode);
}

function startClock() {
  const tick = () => ($("liveDate").textContent = new Date().toLocaleString("ar-EG"));
  tick();
  setInterval(tick, 1000);
}

function buildNav() {
  const n = $("navMenu");
  n.innerHTML = "";
  const role = getCurrentRole();
  navItems
    .filter(([id]) => canAccessSection(role, id))
    .forEach(([id, title]) => {
    const b = document.createElement("button");
    b.className = "btn secondary nav-btn";
    b.dataset.section = id;
    b.textContent = title;
    b.addEventListener("click", () => showSection(id, title));
    n.appendChild(b);
  });
}

function showSection(id, title) {
  if (!canAccessSection(getCurrentRole(), id)) return alert("ليس لديك صلاحية لهذا القسم");
  $("sectionTitle").textContent = title;
  document.querySelectorAll(".page-section").forEach((x) => x.classList.add("hidden"));
  $(id).classList.remove("hidden");
  if (id === "reports") renderReports();
  if (id === "records") renderRecords();

  // Close mobile menu on section change
  document.querySelector(".sidebar").classList.remove("active");
  if ($("sidebarOverlay")) $("sidebarOverlay").classList.remove("active");
}

function bindInventory() {
  $("productForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const pid = $("productId").value || id("prd");
    const row = {
      id: pid,
      name: $("productName").value.trim(),
      barcode: $("productBarcode").value.trim() || genBarcode(),
      qty: Number($("productQty").value || 0),
      salePrice: Number($("productSalePrice").value || 0),
      costPrice: Number($("productCostPrice").value || 0),
      warehouseId: $("productWarehouse").value,
    };
    const i = app.state.products.findIndex((x) => x.id === pid);
    if (i >= 0) app.state.products[i] = row;
    else app.state.products.push(row);
    $("productForm").reset();
    $("productId").value = "";
    saveState();
  });
  $("inventorySearch").addEventListener("input", renderInventory);
  if ($("inventoryScanBtn")) {
    $("inventoryScanBtn").addEventListener("click", () => openScanner("inventory"));
  }
  if ($("inventoryFocusBtn")) {
    $("inventoryFocusBtn").addEventListener("click", () => $("inventorySearch").focus());
  }
  $("quickProductForm").addEventListener("submit", (e) => {
    e.preventDefault();
    app.state.products.push({
      id: id("prd"),
      name: $("quickProductName").value.trim(),
      barcode: genBarcode(),
      qty: Number($("quickProductQty").value || 0),
      salePrice: Number($("quickProductSale").value || 0),
      costPrice: Number($("quickProductCost").value || 0),
      warehouseId: $("quickProductWarehouse").value,
    });
    $("quickProductForm").reset();
    hide("quickAddModal");
    saveState();
  });
  if ($("inventoryBackToShowroom")) {
    $("inventoryBackToShowroom").addEventListener("click", () => {
      app.inventoryViewWarehouseId = null;
      renderAll();
    });
  }
}

function renderInventory() {
  const q = $("inventorySearch").value.trim();
  const viewWh = app.inventoryViewWarehouseId || getShowroomWarehouseId();
  const searchAllWarehouses = Boolean(q);
  
  if ($("inventoryScopeLabel")) {
    $("inventoryScopeLabel").textContent = searchAllWarehouses
      ? "عرض المخزن: نتائج البحث في جميع المخازن"
      : `عرض المخزن: ${getWarehouseName(viewWh)}`;
  }
  
  if ($("inventoryBackToShowroom")) $("inventoryBackToShowroom").classList.toggle("hidden", !app.inventoryViewWarehouseId);
  
  let filteredProducts = app.state.products.filter((p) => searchAllWarehouses || p.warehouseId === viewWh);
  
  if (q) {
    filteredProducts = filteredProducts
      .map((p) => ({ p, score: scoreProductForHint(q, p) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.p.qty || 0) - Number(a.p.qty || 0))
      .map((item) => item.p);
  }
  
  $("inventoryTable").innerHTML =
    filteredProducts
      .map((p) => {
        const wn = app.state.warehouses.find((w) => w.id === p.warehouseId)?.name || "-";
        return `<tr>
          <td>${p.name}</td><td>${p.barcode}</td><td>${p.qty}</td><td>${money(p.salePrice)}</td><td>${money(p.costPrice)}</td><td>${wn}</td>
          <td>
            <button class="btn secondary" onclick="window.kiroEditProduct('${p.id}')">تعديل</button>
            <button class="btn danger" onclick="window.kiroDeleteProduct('${p.id}')">حذف</button>
            <button class="btn primary" onclick="window.kiroPrintBarcode('${p.barcode}')">طباعة باركود</button>
          </td>
        </tr>`;
      })
      .join("") || "<tr><td colspan='7'>لا يوجد نتائج</td></tr>";
}

function mountTx(sectionId, title, cfg) {
  $(sectionId).innerHTML = `
    <div class="card">
      <h3>${title}</h3>
      <div class="form-grid">
        <input id="${sectionId}CustomerInput" list="${sectionId}CustomersList" placeholder="اسم العميل أو رقم الهاتف" />
        <datalist id="${sectionId}CustomersList"></datalist>
        ${cfg.fawry ? "" : `<select id="${sectionId}Warehouse"></select>`}
        <input id="${sectionId}Barcode" placeholder="باركود / اسم المنتج" />
        <button id="${sectionId}ScanBtn" class="btn secondary scan-btn" type="button" title="فتح الكاميرا" aria-label="فتح الكاميرا">📷</button>
        <button id="${sectionId}FocusBtn" class="btn primary scan-btn" type="button" title="تفعيل القارئ الخارجي" aria-label="تفعيل القارئ الخارجي">🏷️</button>
        <input id="${sectionId}Qty" type="number" min="0.01" step="0.01" value="1" />
        <input id="${sectionId}Price" type="number" min="0" step="0.01" placeholder="السعر (اختياري)" />
        ${cfg.fawry ? `<select id="${sectionId}Method"><option>كارت</option><option>تحويل</option><option>نقدا</option><option>أخرى</option></select>` : ""}
        <button id="${sectionId}AddItem" class="btn secondary">إضافة منتج</button>
      </div>
      <div class="form-grid">
        <select id="${sectionId}PaymentStatus"><option>مدفوع بالكامل</option><option>جزئي</option><option>آجل</option></select>
        <input id="${sectionId}PaidAmount" type="number" step="0.01" min="0" placeholder="المدفوع" />
        <select id="${sectionId}DiscountType"><option value="none">بدون خصم</option><option value="percent">خصم نسبة %</option><option value="fixed">خصم مبلغ</option></select>
        <input id="${sectionId}DiscountValue" type="number" step="0.01" min="0" placeholder="قيمة الخصم" />
      </div>
      <div class="table-wrap">
        <table><thead><tr><th>المنتج</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th><th>حذف</th></tr></thead><tbody id="${sectionId}Cart"></tbody></table>
      </div>
      <div class="kpi-grid">
        <div class="kpi-card"><h4>المبلغ الكلي</h4><strong id="${sectionId}SubTotal">${money(0)}</strong></div>
        <div class="kpi-card"><h4>بعد الخصم</h4><strong id="${sectionId}AfterDiscount">${money(0)}</strong></div>
        <div class="kpi-card"><h4>المدفوع</h4><strong id="${sectionId}PaidView">${money(0)}</strong></div>
        <div class="kpi-card"><h4>المتبقي</h4><strong id="${sectionId}Remaining">${money(0)}</strong></div>
      </div>
      <div class="inline-actions">
        <strong id="${sectionId}Total">الإجمالي: ${money(0)}</strong>
        <button id="${sectionId}Save" class="btn primary">حفظ</button>
        ${cfg.archive ? `<button id="${sectionId}Archive" class="btn secondary">أرشيف</button>` : ""}
        <button id="${sectionId}Print" class="btn secondary">طباعة</button>
      </div>
    </div>`;
  $(`${sectionId}AddItem`).addEventListener("click", () => addTemp(sectionId));
  $(`${sectionId}ScanBtn`).addEventListener("click", () => openScanner(sectionId));
  $(`${sectionId}FocusBtn`).addEventListener("click", () => $(`${sectionId}Barcode`).focus());
  $(`${sectionId}Barcode`).addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      addTemp(sectionId);
    }
  });
  $(`${sectionId}Barcode`).addEventListener("input", (e) => {
    updateProductHintsForSection(sectionId, e.target.value || "");
  });
  bindSmartSuggestInput(
    `${sectionId}Barcode`,
    () => {
      const wh = sectionId === "fawry" ? "" : $(`${sectionId}Warehouse`)?.value || app.state.warehouses[0]?.id;
      return app.state.products.filter((p) => !wh || p.warehouseId === wh);
    },
    (p) => {
      $(`${sectionId}Barcode`).value = p.name;
    }
  );
  $(`${sectionId}Save`).addEventListener("click", () => saveTx(sectionId, cfg, false));
  if (cfg.archive) $(`${sectionId}Archive`).addEventListener("click", () => saveTx(sectionId, cfg, true));
  $(`${sectionId}Print`).addEventListener("click", () => printSection(sectionId, title));
  $(`${sectionId}DiscountType`).addEventListener("change", () => renderTemp(sectionId));
  $(`${sectionId}DiscountValue`).addEventListener("input", () => renderTemp(sectionId));
  $(`${sectionId}PaidAmount`).addEventListener("input", () => renderTemp(sectionId));
}

function addTemp(sectionId) {
  const q = $(`${sectionId}Barcode`).value.trim();
  if (!q) return alert("أدخل اسم المنتج أو الباركود");
  const qty = Number($(`${sectionId}Qty`).value || 1);
  const wh = $(`${sectionId}Warehouse`)?.value || "";
  const isFawry = sectionId === "fawry";
  const cPrice = Number($(`${sectionId}Price`).value || 0);

  const pool = app.state.products.filter((x) => isFawry || x.warehouseId === wh);

  // 1. Literal Exact Match (Highest Priority)
  let p = pool.find((x) => 
    (x.barcode && x.barcode.trim() === q) || 
    (x.name && x.name.trim() === q)
  );

  // 2. Normalized Exact Match
  if (!p) {
    const nq = normalizeHintText(q);
    p = pool.find((x) => 
      normalizeHintText(x.barcode || "") === nq || 
      normalizeHintText(x.name || "") === nq
    );
  }

  // 3. Scored Match (Prefix / Contains)
  if (!p) {
    const scored = pool
      .map((x) => ({ x, score: scoreProductForHint(q, x) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.x.qty || 0) - Number(a.x.qty || 0));
    
    if (scored.length > 0) {
      p = scored[0].x;
    }
  }

  if (!p) return alert(isFawry ? "المنتج غير موجود" : "المنتج غير موجود في المخزن المحدد");
  if (qty <= 0) return alert("الكمية غير صحيحة");

  const row = app.temp[sectionId].find((x) => x.productId === p.id);
  if (row) {
    row.qty += qty;
  } else {
    app.temp[sectionId].push({ 
      productId: p.id, 
      productName: p.name, 
      barcode: p.barcode, 
      qty, 
      price: cPrice > 0 ? cPrice : p.salePrice, 
      costPrice: p.costPrice, 
      warehouseId: p.warehouseId 
    });
  }

  $(`${sectionId}Barcode`).value = "";
  $(`${sectionId}Price`).value = "";
  $(`${sectionId}Qty`).value = "1";
  $(`${sectionId}Barcode`).focus();
  renderTemp(sectionId);
}

function renderTemp(sectionId) {
  $(`${sectionId}Cart`).innerHTML =
    app.temp[sectionId]
      .map(
        (i, idx) =>
          `<tr><td>${i.productName}</td><td>${i.qty}</td><td>${money(i.price)}</td><td>${money(i.qty * i.price)}</td><td><button class="btn danger" onclick="window.kiroRemoveTempItem('${sectionId}',${idx})">حذف</button></td></tr>`
      )
      .join("") || "<tr><td colspan='5'>لا توجد منتجات</td></tr>";
  const sub = app.temp[sectionId].reduce((a, b) => a + b.qty * b.price, 0);
  const dType = $(`${sectionId}DiscountType`)?.value || "none";
  const dVal = Number($(`${sectionId}DiscountValue`)?.value || 0);
  const after = discount(sub, dType, dVal);
  const paid = Number($(`${sectionId}PaidAmount`)?.value || 0);
  const remaining = Math.max(0, after - paid);
  $(`${sectionId}SubTotal`).textContent = money(sub);
  $(`${sectionId}AfterDiscount`).textContent = money(after);
  $(`${sectionId}PaidView`).textContent = money(paid);
  $(`${sectionId}Remaining`).textContent = money(remaining);
  $(`${sectionId}Total`).textContent = `المجموع: ${money(after)}`;
}

function saveTx(sectionId, cfg, archiveMode) {
  if (!app.temp[sectionId].length) return alert("لا توجد منتجات لإضافة البيع");
  const typedCustomer = $(`${sectionId}CustomerInput`)?.value?.trim() || "";
  let customer = findCustomerByNameOrPhone(typedCustomer);

  // Auto-create customer from typed name/phone when not found.
  if (typedCustomer && !customer) {
    const normalizedTyped = normalizeDigits(typedCustomer);
    const looksLikePhone = /^\d{6,}$/.test(normalizedTyped);
    customer = {
      id: id("cus"),
      name: looksLikePhone ? `العميل ${normalizedTyped}` : typedCustomer,
      phone: looksLikePhone ? normalizedTyped : "",
      address: "",
      debt: 0,
      ledger: [],
    };
    app.state.customers.push(customer);
  }
  const pStatus = $(`${sectionId}PaymentStatus`).value;
  const paid = Number($(`${sectionId}PaidAmount`).value || 0);
  const dType = $(`${sectionId}DiscountType`).value;
  const dVal = Number($(`${sectionId}DiscountValue`).value || 0);
  const warehouseId = $(`${sectionId}Warehouse`)?.value || "";
  const isReturnTx = sectionId === "salesReturns" || sectionId === "invoiceReturns";
  const invoiceNumber = sectionId === "invoices" ? nextInvoiceNumber() : null;
  const salesNumber = sectionId === "sales" ? nextSalesNumber() : null;
  const sub = app.temp[sectionId].reduce((a, b) => a + b.qty * b.price, 0);
  const total = discount(sub, dType, dVal);
  const remain = Math.max(0, total - paid);

  if (!archiveMode) {
    for (const it of app.temp[sectionId]) {
      const p = app.state.products.find((x) => x.id === it.productId);
      if (!p) return alert(`المنتج غير موجود: ${it.productName}`);
      if (p.qty + cfg.effect * it.qty < 0) return alert(` الكمية غير كافية: ${it.productName}`);
    }
    for (const it of app.temp[sectionId]) {
      const p = app.state.products.find((x) => x.id === it.productId);
      p.qty += cfg.effect * it.qty;
    }
  }

  const entry = {
    id: id("txn"),
    customerId: customer?.id || "",
    customerName: customer?.name || typedCustomer || "عميل مجهول",
    warehouseId,
    date: nowISO(),
    items: structuredClone(app.temp[sectionId]),
    paymentStatus: pStatus,
    paidAmount: paid,
    remainingAmount: remain,
    discountType: dType,
    discountValue: dVal,
    subtotal: sub,
    total,
    sectionId,
    invoiceNumber,
    salesNumber,
    paymentMethod: cfg.fawry ? $(`${sectionId}Method`).value : "",
  };

  if (archiveMode && cfg.target === "invoices") app.state.archivedInvoices.push(entry);
  else app.state[cfg.target].push(entry);

  if (customer) {
    customer.ledger.push({
      id: id("led"),
      type: txName(sectionId),
      amount: total,
      paidAmount: paid,
      remainingAmount: isReturnTx ? Number(customer.debt || 0) - total : remain,
      date: entry.date,
      refId: entry.id,
      source: cfg.target,
    });
    if (isReturnTx) {
      customer.debt = Number(customer.debt || 0) - total;
    } else if (pStatus === "مدفوع" || pStatus === "آجل") {
      customer.debt = Number(customer.debt || 0) + remain;
    }
  }

  app.temp[sectionId] = [];
  $(`${sectionId}PaidAmount`).value = "";
  $(`${sectionId}DiscountValue`).value = "";
  if ($(`${sectionId}CustomerInput`)) $(`${sectionId}CustomerInput`).value = "";
  renderTemp(sectionId);
  saveState();
}

function bindCustomers() {
  $("customerForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const cid = $("customerId").value || id("cus");
    const row = {
      id: cid,
      name: $("customerName").value.trim(),
      phone: $("customerPhone").value.trim(),
      address: $("customerAddress").value.trim(),
      debt: Number($("customerDebt").value || 0),
      ledger: app.state.customers.find((c) => c.id === cid)?.ledger || [],
    };
    const i = app.state.customers.findIndex((x) => x.id === cid);
    if (i >= 0) app.state.customers[i] = row;
    else app.state.customers.push(row);
    $("customerForm").reset();
    $("customerId").value = "";
    saveState();
  });
  $("saveDebtPayment").addEventListener("click", () => {
    const typed = $("debtCustomerInput").value.trim();
    const found = findCustomerByNameOrPhone(typed);
    const cid = found?.id || "";
    const amount = Number($("debtPayment").value || 0);
    if (!cid || amount <= 0) return alert("اختر عميلًا وقم بإدخال مبلغ صحيح");
    const c = app.state.customers.find((x) => x.id === cid);
    if (!c) return;
    c.debt = Math.max(0, Number(c.debt || 0) - amount);
    c.ledger.push({ id: id("led"), type: "دفعة سداد", amount, paidAmount: amount, remainingAmount: c.debt, date: nowISO(), source: "payments" });
    $("debtCustomerInput").value = c.name;
    $("debtPayment").value = "";
    saveState();
  });
}

function renderCustomers() {
  $("customersTable").innerHTML =
    app.state.customers
      .map(
        (c) => `<tr>
        <td>${c.name}</td><td>${c.phone || "-"}</td><td>${c.address || "-"}</td><td>${money(c.debt || 0)}</td>
        <td>
          <button class="btn secondary" onclick="window.kiroEditCustomer('${c.id}')">تعديل</button>
          <button class="btn danger" onclick="window.kiroDeleteCustomer('${c.id}')">حذف</button>
          <button class="btn primary" onclick="window.kiroViewCustomerLedger('${c.id}')">عرض المعاملات</button>
        </td>
      </tr>`
      )
      .join("") || "<tr><td colspan='5'>لا يوجد عملاء</td></tr>";
}

function bindWarehouses() {
  $("warehouseForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const wid = $("warehouseId").value;
    const name = $("warehouseName").value.trim();
    if (!name) return;
    const dup = app.state.warehouses.find((w) => w.name.trim() === name && w.id !== wid);
    if (dup) return alert("اسم المستودع مستخدم بالفعل");
    if (wid) {
      const idx = app.state.warehouses.findIndex((w) => w.id === wid);
      if (idx >= 0) app.state.warehouses[idx].name = name;
    } else {
      app.state.warehouses.push({ id: id("wh"), name });
    }
    $("warehouseForm").reset();
    $("warehouseId").value = "";
    saveState();
  });
  $("transferBtn").addEventListener("click", transferStock);
  $("transferFrom").addEventListener("change", renderTransferProducts);
}

function transferStock() {
  const from = $("transferFrom").value;
  const to = $("transferTo").value;
  const productId = $("transferProduct").value;
  const qty = Number($("transferQty").value || 0);
  if (!from || !to || !productId || qty <= 0 || from === to) return alert("الرجاء ملء جميع الحقول بشكل صحيح");
  const src = app.state.products.find((p) => p.id === productId && p.warehouseId === from);
  if (!src || src.qty < qty) return alert("الكمية غير كافية");
  src.qty -= qty;
  let dst = app.state.products.find((p) => p.barcode === src.barcode && p.warehouseId === to);
  if (!dst) {
    dst = { ...src, id: id("prd"), qty: 0, warehouseId: to };
    app.state.products.push(dst);
  }
  dst.qty += qty;
  app.state.transfers.push({ id: id("trn"), from, to, productId: src.id, qty, date: nowISO() });
  $("transferQty").value = "";
  saveState();
}

function renderWarehouses() {
  $("warehouseList").innerHTML = app.state.warehouses
    .map(
      (w) => `<tr>
        <td>${w.name}</td>
        <td>
          <button class="btn secondary" onclick="window.kiroEnterWarehouse('${w.id}')">دخول المستودع</button>
          <button class="btn primary" onclick="window.kiroEditWarehouse('${w.id}')">تعديل</button>
          <button class="btn danger" onclick="window.kiroDeleteWarehouse('${w.id}')">حذف</button>
        </td>
      </tr>`
    )
    .join("");
}

function bindRecords() {
  $("recordType").innerHTML = recordTypes.map(([k, l]) => `<option value="${k}">${l}</option>`).join("");
  $("recordSearch").addEventListener("input", renderRecords);
  $("recordType").addEventListener("change", renderRecords);
}

function renderRecords() {
  const type = $("recordType").value || "sales";
  const q = $("recordSearch").value.trim().toLowerCase();
  $("recordsTable").innerHTML =
    (app.state[type] || [])
      .filter(
        (r) =>
          !q ||
          (r.customerName || "").toLowerCase().includes(q) ||
          (r.date || "").includes(q) ||
          String(r.invoiceNumber || "").includes(q) ||
          String(r.salesNumber || "").includes(q)
      )
      .map(
        (r) => `<tr>
        <td>${fmtDate(r.date)}</td><td>${r.invoiceNumber ? `#${r.invoiceNumber} - ` : r.salesNumber ? `#${r.salesNumber} - ` : ""}${r.customerName}</td><td>${money(r.total || 0)}</td><td>${r.paymentStatus || "-"}</td>
        <td>
          <button class="btn secondary" onclick="window.kiroShowRecordDetails('${type}','${r.id}')">عرض التفاصيل</button>
          <button class="btn primary" onclick="window.kiroPrintRecord('${type}','${r.id}')">طباعة</button>
          <button class="btn danger" onclick="window.kiroDeleteRecord('${type}','${r.id}')">حذف</button>
        </td>
      </tr>`
      )
      .join("") || "<tr><td colspan='5'>لا يوجد نتائج</td></tr>";
}

function bindReports() {
  $("runReports").addEventListener("click", renderReports);
  $("printReport").addEventListener("click", () => printHtml($("reports").innerHTML, "تقرير"));
  if ($("runCustomProfitReport")) {
    $("runCustomProfitReport").addEventListener("click", renderCustomProfitReport);
  }
  if ($("showAllProfitReport")) {
    $("showAllProfitReport").addEventListener("click", () => {
      $("profitFromDate").value = "";
      $("profitToDate").value = "";
      renderCustomProfitReport();
    });
  }
}

function renderCustomProfitReport() {
  const from = $("profitFromDate").value.trim();
  const to = $("profitToDate").value.trim();

  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (from && !dateRegex.test(from)) {
    return alert("يرجى إدخال تاريخ البداية بصيغة صحيحة (مثال: 2020-01-01) أو اتركه فارغاً للبحث منذ البداية");
  }
  if (to && !dateRegex.test(to)) {
    return alert("يرجى إدخال تاريخ النهاية بصيغة صحيحة (مثال: 2026-12-31) أو اتركه فارغاً للبحث حتى اليوم");
  }

  const dateOk = (dt) => {
    const d = dt.slice(0, 10);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  };

  const rows = [];
  const pushRows = (entries, sourceTitle, sign, sourceKey) => {
    (entries || []).forEach((e) => {
      if (!dateOk(e.date)) return;
      rows.push({
        sourceTitle,
        sourceKey,
        label: e.customerName || "غير محدد",
        ref: e.id || "-",
        date: e.date,
        profit: calcEntryProfit(e, sign),
        sign,
      });
    });
  };

  pushRows(app.state.invoices, "فاتورة", 1, "invoices");
  pushRows(app.state.archivedInvoices, "أرشيف فواتير", 1, "archivedInvoices");
  pushRows(app.state.sales, "بيع", 1, "sales");
  pushRows(app.state.fawrySales, "بيع فوري", 1, "fawrySales");
  pushRows(app.state.salesReturns, "ارتجع بيع", -1, "salesReturns");
  pushRows(app.state.invoiceReturns, "ارتجع فاتورة", -1, "invoiceReturns");

  rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  const totalProfit = rows.reduce((a, r) => a + r.profit, 0);

  // Calculate breakdown
  const breakdown = {};
  rows.forEach(r => {
    if (!breakdown[r.sourceTitle]) breakdown[r.sourceTitle] = 0;
    breakdown[r.sourceTitle] += r.profit;
  });

  const breakdownHtml = Object.entries(breakdown).map(([title, val]) => `
    <div class="kpi-card" style="padding: 10px; background: var(--bg-soft); border: 1px solid var(--line);">
      <h5 style="margin:0 0 5px;">${title}</h5>
      <strong style="color: ${val >= 0 ? "var(--success)" : "var(--danger)"}">${money(val)}</strong>
    </div>
  `).join("");

  const headerText = (from || to) 
    ? `نتائج تقرير الأرباح الشامل ${from ? 'من ' + from : ''} ${to ? 'إلى ' + to : ''}`
    : `نتائج تقرير الأرباح الشامل (منذ البداية)`;

  let html = `
    <div class="card" id="customProfitReportContent">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
        <h4 style="margin:0;">${headerText}</h4>
        <button class="btn secondary" onclick="window.kiroPrintCustomProfitReport()">طباعة هذا التقرير</button>
      </div>

      <div class="kpi-grid" style="margin-bottom: 15px;">
        <div class="kpi-card" style="background: var(--primary); color: #fff; grid-column: span 2;">
          <h4 style="color: #fff;">إجمالي صافي الربح النهائي</h4>
          <strong style="font-size: 28px;">${money(totalProfit)}</strong>
        </div>
        ${breakdownHtml}
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>المصدر</th>
              <th>العميل/الرقم</th>
              <th>التاريخ</th>
              <th>الربح</th>
              <th>إجراءات</th>
            </tr>
          </thead>
          <tbody>
            ${
              rows.length
                ? rows
                    .map(
                      (r) => `
              <tr>
                <td>${r.sourceTitle}</td>
                <td>${r.label}</td>
                <td>${fmtDate(r.date)}</td>
                <td style="color: ${r.profit >= 0 ? "var(--success)" : "var(--danger)"}">${money(r.profit)}</td>
                <td><button class="btn secondary" onclick="window.kiroShowProfitItemDetails('${r.sourceKey}','${r.ref}', ${r.sign})">التفاصيل</button></td>
              </tr>`
                    )
                    .join("")
                : "<tr><td colspan='5'>لا توجد عمليات في هذه الفترة</td></tr>"
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
  $("customProfitReportResult").innerHTML = html;
}

window.kiroPrintCustomProfitReport = () => {
  const content = $("customProfitReportContent").innerHTML;
  // Remove the print button from the HTML to be printed
  const cleanHtml = content.replace(/<button.*?>.*?<\/button>/g, "");
  printHtml(cleanHtml, "تقرير أرباح شامل");
};

function renderReports() {
  const todayStr = new Date().toISOString().slice(0, 10);
  if (!$("reportDate").value) $("reportDate").value = todayStr;
  
  if (!$("reportMonth").children.length) {
    $("reportMonth").innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
    $("reportMonth").value = String(new Date().getMonth() + 1);
  }
  
  const d = $("reportDate").value.trim();
  const month = Number($("reportMonth").value);
  const y = new Date().getFullYear();

  // Basic validation for manual input
  if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    return alert("يرجى إدخال التاريخ بصيغة: YYYY-MM-DD (مثال: 2026-04-19)");
  }

  const ds = app.state.sales.filter((x) => x.date.startsWith(d)).reduce((a, b) => a + (b.total || 0), 0);
  const di = app.state.invoices.filter((x) => x.date.startsWith(d)).reduce((a, b) => a + (b.total || 0), 0);
  const dr = [...app.state.salesReturns, ...app.state.invoiceReturns].filter((x) => x.date.startsWith(d)).reduce((a, b) => a + (b.total || 0), 0);
  const df = app.state.fawrySales.filter((x) => x.date.startsWith(d)).reduce((a, b) => a + (b.total || 0), 0);
  const net = ds + di + df - dr;
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    return [...app.state.sales, ...app.state.invoices, ...app.state.fawrySales]
      .filter((x) => {
        const dt = new Date(x.date);
        return dt.getFullYear() === y && dt.getMonth() + 1 === m;
      })
      .reduce((a, b) => a + (b.total || 0), 0);
  });
  const salesR = summarizeTransactions(app.state.sales, d, month, y);
  const invoicesR = summarizeTransactions(app.state.invoices, d, month, y);
  const salesReturnsR = summarizeTransactions(app.state.salesReturns, d, month, y);
  const invoiceReturnsR = summarizeTransactions(app.state.invoiceReturns, d, month, y);
  const fawryR = summarizeTransactions(app.state.fawrySales, d, month, y);

  const stockQty = app.state.products.reduce((a, p) => a + Number(p.qty || 0), 0);
  const stockCost = app.state.products.reduce((a, p) => a + Number(p.qty || 0) * Number(p.costPrice || 0), 0);
  const stockSale = app.state.products.reduce((a, p) => a + Number(p.qty || 0) * Number(p.salePrice || 0), 0);
  const lowStock = app.state.products
    .filter((p) => Number(p.qty || 0) <= 5)
    .sort((a, b) => Number(a.qty || 0) - Number(b.qty || 0))
    .slice(0, 12);
  const warehouseStats = (app.state.warehouses || []).map((w) => {
    const rows = app.state.products.filter((p) => p.warehouseId === w.id);
    const qty = rows.reduce((a, p) => a + Number(p.qty || 0), 0);
    const value = rows.reduce((a, p) => a + Number(p.qty || 0) * Number(p.costPrice || 0), 0);
    return { name: w.name, count: rows.length, qty, value };
  });

  const debtTotal = app.state.customers.reduce((a, c) => a + Number(c.debt || 0), 0);
  const debtCustomers = app.state.customers
    .filter((c) => Number(c.debt || 0) > 0)
    .sort((a, b) => Number(b.debt || 0) - Number(a.debt || 0));
  const debtPaymentsToday = app.state.customers.reduce(
    (sum, c) =>
      sum +
      (c.ledger || [])
        .filter((l) => String(l.type || "").includes("دفعة") && String(l.date || "").startsWith(d))
        .reduce((a, l) => a + Number(l.paidAmount || l.amount || 0), 0),
    0
  );
  const topProducts = buildTopProducts([
    ...app.state.sales,
    ...app.state.invoices,
    ...app.state.fawrySales,
    ...app.state.salesReturns,
    ...app.state.invoiceReturns,
  ]);

  $("reportSummary").innerHTML = `
    <div class="kpi-card"><h4>المبيعات اليوم</h4><strong>${money(ds)}</strong></div>
    <div class="kpi-card"><h4>الفواتير اليوم</h4><strong>${money(di)}</strong></div>
    <div class="kpi-card"><h4>المرتجعات اليوم</h4><strong>${money(dr)}</strong></div>
    <div class="kpi-card"><h4>المبيعات عبر فورى اليوم</h4><strong>${money(df)}</strong></div>
    <div class="kpi-card"><h4>الصافي اليوم</h4><strong>${money(net)}</strong></div>
    <div class="kpi-card"><h4>إيراد الشهر المحدد</h4><strong>${money(monthly[month - 1] || 0)}</strong></div>
  `;
  $("reportDetails").innerHTML = `
    <div class="card">
      <h3>تقرير شامل حسب الأقسام</h3>
      <div class="kpi-grid">
        <div class="kpi-card"><h4>عدد المنتجات</h4><strong>${app.state.products.length}</strong></div>
        <div class="kpi-card"><h4>إجمال كمية المخزون</h4><strong>${stockQty}</strong></div>
        <div class="kpi-card"><h4>قيمة المخزون (تكلفة)</h4><strong>${money(stockCost)}</strong></div>
        <div class="kpi-card"><h4>قيمة المخزون (بيع)</h4><strong>${money(stockSale)}</strong></div>
        <div class="kpi-card"><h4>إجمال الديون</h4><strong>${money(debtTotal)}</strong></div>
        <div class="kpi-card"><h4>سداد الديون اليوم</h4><strong>${money(debtPaymentsToday)}</strong></div>
      </div>
    </div>

    ${buildSectionReportHtml("المبيعات اليومية", salesR)}
    ${buildSectionReportHtml("الفواتير", invoicesR)}
    ${buildSectionReportHtml("مرتجع المبيعات", salesReturnsR)}
    ${buildSectionReportHtml("مرتجع الفواتير", invoiceReturnsR)}
    ${buildSectionReportHtml("مبيعات فورى", fawryR)}

    <div class="card">
      <h3>تقرير شامل حسب الأقسام</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>القسم</th><th>عدد المنتجات</th><th>إجمال الكمية</th><th>قيمة التكلفة</th></tr></thead>
          <tbody>
            ${
              warehouseStats.map((w) => `<tr><td>${w.name}</td><td>${w.count}</td><td>${w.qty}</td><td>${money(w.value)}</td></tr>`).join("") ||
              "<tr><td colspan='4'>لا توجد بيانات</td></tr>"
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>تقرير المنتجات منخفضة الكمية</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>المنتج</th><th>الكمية</th><th>سعر البيع</th><th>القسم</th></tr></thead>
          <tbody>
            ${
              lowStock
                .map((p) => `<tr><td>${p.name}</td><td>${p.qty}</td><td>${money(p.salePrice || 0)}</td><td>${getWarehouseName(p.warehouseId)}</td></tr>`)
                .join("") || "<tr><td colspan='4'>لا يوجد منتجات منخفضة الكمية حاليًا</td></tr>"
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>تقرير الديون</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>العميل</th><th>الهاتف</th><th>قيمة الديون</th><th>عدد الحركات</th></tr></thead>
          <tbody>
            ${
              debtCustomers
                .map((c) => `<tr><td>${c.name}</td><td>${c.phone || "-"}</td><td>${money(c.debt || 0)}</td><td>${(c.ledger || []).length}</td></tr>`)
                .join("") || "<tr><td colspan='4'>لا توجد بيانات</td></tr>"
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3>أكثر المنتجات حركة</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>المنتج</th><th>إجمال الكمية</th><th>إجمال القيمة</th></tr></thead>
          <tbody>
            ${
              topProducts
                .map((p) => `<tr><td>${p.name}</td><td>${p.qty}</td><td>${money(p.value)}</td></tr>`)
                .join("") || "<tr><td colspan='3'>لا توجد عمليات كافية</td></tr>"
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
  decorateReportSections();
  renderChart(monthly);
}

function summarizeTransactions(rows, day, month, year) {
  const list = rows || [];
  const totalAll = list.reduce((a, x) => a + Number(x.total || 0), 0);
  const paidAll = list.reduce((a, x) => a + Number(x.paidAmount || 0), 0);
  const remAll = list.reduce((a, x) => a + Number(x.remainingAmount || 0), 0);
  const byDay = list.filter((x) => String(x.date || "").startsWith(day));
  const byMonth = list.filter((x) => {
    const dt = new Date(x.date);
    return dt.getFullYear() === year && dt.getMonth() + 1 === month;
  });
  return {
    countAll: list.length,
    countDay: byDay.length,
    countMonth: byMonth.length,
    totalAll,
    paidAll,
    remAll,
    totalDay: byDay.reduce((a, x) => a + Number(x.total || 0), 0),
    totalMonth: byMonth.reduce((a, x) => a + Number(x.total || 0), 0),
  };
}

function buildSectionReportHtml(title, stats) {
  return `
    <div class="card">
      <h3>${title}</h3>
      <div class="kpi-grid">
        <div class="kpi-card"><h4>عدد العمليات</h4><strong>${stats.countAll}</strong></div>
        <div class="kpi-card"><h4>العمليات اليوم</h4><strong>${stats.countDay}</strong></div>
        <div class="kpi-card"><h4>العمليات الشهر</h4><strong>${stats.countMonth}</strong></div>
        <div class="kpi-card"><h4>إجمالى القسم</h4><strong>${money(stats.totalAll)}</strong></div>
        <div class="kpi-card"><h4>مدفوع</h4><strong>${money(stats.paidAll)}</strong></div>
        <div class="kpi-card"><h4>متبق</h4><strong>${money(stats.remAll)}</strong></div>
        <div class="kpi-card"><h4>إجمالى اليوم</h4><strong>${money(stats.totalDay)}</strong></div>
        <div class="kpi-card"><h4>إجمالى الشهر</h4><strong>${money(stats.totalMonth)}</strong></div>
      </div>
    </div>
  `;
}

function buildTopProducts(entries) {
  const map = new Map();
  (entries || []).forEach((e) => {
    (e.items || []).forEach((i) => {
      const k = i.productName || "غير محدد";
      const qty = Number(i.qty || 0);
      const value = qty * Number(i.price || 0);
      if (!map.has(k)) map.set(k, { name: k, qty: 0, value: 0 });
      const row = map.get(k);
      row.qty += qty;
      row.value += value;
    });
  });
  return Array.from(map.values())
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 12);
}

function calcEntryProfit(entry, sign = 1) {
  const items = entry?.items || [];
  return items.reduce((sum, i) => sum + (Number(i.price || 0) - Number(i.costPrice || 0)) * Number(i.qty || 0), 0) * sign;
}

function calcProfitTotal(datePredicate) {
  const sumBy = (entries, sign) =>
    (entries || []).reduce((sum, e) => {
      if (!datePredicate(e.date)) return sum;
      return sum + calcEntryProfit(e, sign);
    }, 0);
  return (
    sumBy(app.state.invoices, 1) +
    sumBy(app.state.archivedInvoices, 1) +
    sumBy(app.state.sales, 1) +
    sumBy(app.state.fawrySales, 1) +
    sumBy(app.state.salesReturns, -1) +
    sumBy(app.state.invoiceReturns, -1)
  );
}

function getProfitRows(period) {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const dateOk = (dateValue) => {
    const raw = String(dateValue || "");
    if (!raw) return false;
    if (period === "all") return true;
    if (period === "day") return raw.startsWith(today);
    const d = new Date(raw);
    if (period === "month") return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    if (period === "year") return d.getFullYear() === now.getFullYear();
    return false;
  };
  const rows = [];
  const pushRows = (entries, sourceTitle, sign, sourceKey) => {
    (entries || []).forEach((e) => {
      if (!dateOk(e.date)) return;
      rows.push({
        sourceTitle,
        sourceKey,
        label: e.customerName || "غير محدد",
        ref: e.id || "-",
        date: e.date,
        profit: calcEntryProfit(e, sign),
        sign
      });
    });
  };
  pushRows(app.state.invoices, "فاتورة", 1, "invoices");
  pushRows(app.state.archivedInvoices, "أرشيف فواتير", 1, "archivedInvoices");
  pushRows(app.state.sales, "بيع", 1, "sales");
  pushRows(app.state.fawrySales, "بيع فوري", 1, "fawrySales");
  pushRows(app.state.salesReturns, "ارتجع بيع", -1, "salesReturns");
  pushRows(app.state.invoiceReturns, "ارتجع فاتورة", -1, "invoiceReturns");
  rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  return rows;
}

window.kiroShowProfitDetails = (period) => {
  if (!$("profitBody")) return;
  const titleMap = {
    day: "ربح اليوم",
    month: "ربح الشهر",
    year: "ربح السنة",
    all: "إجمالي الأرباح (منذ البداية)",
  };
  const rows = getProfitRows(period);
  const total = rows.reduce((a, r) => a + Number(r.profit || 0), 0);
  $("profitTitle").textContent = titleMap[period] || "إجمالي الربح";
  $("profitBody").innerHTML = `
    <p><strong>إجمالي الربح:</strong> ${money(total)}</p>
    <div class="table-wrap">
      <table>
        <thead><tr><th>المصدر</th><th>اسم العملية/العميلة</th><th>التاريخ</th><th>المكسب</th><th>إجراءات</th></tr></thead>
        <tbody>
          ${
            rows.length
              ? rows.map((r) => `<tr>
                  <td>${r.sourceTitle}</td>
                  <td>${r.label} - ${r.ref}</td>
                  <td>${fmtDate(r.date)}</td>
                  <td>${money(r.profit)}</td>
                  <td><button class="btn secondary" onclick="window.kiroShowProfitItemDetails('${r.sourceKey}','${r.ref}', ${r.sign})">تفاصيل المكسب</button></td>
                </tr>`).join("")
              : "<tr><td colspan='5'>لا توجد عمليات في الفترة المحددة</td></tr>"
          }
        </tbody>
      </table>
    </div>
  `;
  show("profitModal");
};

window.kiroShowProfitItemDetails = (sourceKey, refId, sign) => {
  const entry = app.state[sourceKey].find((e) => e.id === refId);
  if (!entry) return alert("العملية غير موجودة");

  const items = entry.items || [];
  const rows = items.map((i) => {
    const unitCost = Number(i.costPrice || 0);
    const unitSale = Number(i.price || 0);
    const unitProfit = (unitSale - unitCost) * sign;
    const totalProfit = unitProfit * Number(i.qty || 0);
    return `
      <tr>
        <td>${i.productName}</td>
        <td>${i.qty}</td>
        <td>${money(unitCost)}</td>
        <td>${money(unitSale)}</td>
        <td>${money(unitProfit)}</td>
        <td>${money(totalProfit)}</td>
      </tr>
    `;
  }).join("");

  const totalProfit = calcEntryProfit(entry, sign);

  const detailHtml = `
    <div style="padding:12px;">
      <p><strong>العميل:</strong> ${entry.customerName}</p>
      <p><strong>التاريخ:</strong> ${fmtDate(entry.date)}</p>
      <div class="table-wrap">
        <table border="1" cellpadding="6" cellspacing="0" width="100%">
          <thead>
            <tr>
              <th>المنتج</th>
              <th>الكمية</th>
              <th>سعر التكلفة</th>
              <th>سعر البيع</th>
              <th>مكسب القطعة</th>
              <th>إجمالي المكسب</th>
            </tr>
          </thead>
          <tbody>
            ${rows || "<tr><td colspan='6'>لا توجد منتجات</td></tr>"}
          </tbody>
          <tfoot>
            <tr>
              <th colspan="5" style="text-align:left;">إجمالي مكسب الفاتورة:</th>
              <th>${money(totalProfit)}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  `;

  // We reuse recordDetailsModal for the profit breakdown
  $("recordDetailsTitle").textContent = "تفاصيل أرباح العملية";
  $("recordDetailsBody").innerHTML = detailHtml;
  show("printRecordDetails");
  show("recordDetailsModal");
};

window.kiroShowLowStock = (warehouseId) => {
  const warehouse = app.state.warehouses.find((w) => w.id === warehouseId);
  if (!warehouse || !$("lowStockBody")) return;
  const rows = app.state.products
    .filter((p) => p.warehouseId === warehouseId && Number(p.qty || 0) <= 5)
    .sort((a, b) => Number(a.qty || 0) - Number(b.qty || 0));
  $("lowStockTitle").textContent = `إجمالي البضائع المنخفضة - ${warehouse.name}`;
  $("lowStockBody").innerHTML = rows.length
    ? `
      <div class="table-wrap">
        <table>
          <thead><tr><th>المنتجات</th><th>الكمية</th><th>سعر البيع</th><th>سعر التكلفة</th></tr></thead>
          <tbody>${rows.map((p) => `<tr><td>${p.name}</td><td>${p.barcode}</td><td>${p.qty}</td><td>${money(p.salePrice || 0)}</td><td>${money(p.costPrice || 0)}</td></tr>`).join("")}</tbody>
        </table>
      </div>
    `
    : `<p>لا توجد منتجات منخفضة في ${warehouse.name}.</p>`;
  show("lowStockModal");
};

function decorateReportSections() {
  const root = $("reportDetails");
  if (!root) return;
  Array.from(root.querySelectorAll(".card")).forEach((card, idx) => {
    if (!card.id) card.id = `reportSection-${idx + 1}`;
    const heading = card.querySelector("h3");
    if (!heading || card.querySelector(".report-card-head")) return;
    const head = document.createElement("div");
    head.className = "report-card-head";
    heading.parentNode.insertBefore(head, heading);
    head.appendChild(heading);
    const btn = document.createElement("button");
    btn.className = "btn secondary report-print-btn";
    btn.type = "button";
    btn.textContent = "طباعة هذا التقرير";
    btn.addEventListener("click", () => window.kiroPrintReportSection(card.id, heading.textContent.trim() || "تقرير"));
    head.appendChild(btn);
  });
}

window.kiroPrintReportSection = (sectionId, title) => {
  const section = document.getElementById(sectionId);
  if (!section) return alert("القسم غير موجود");
  const clone = section.cloneNode(true);
  clone.querySelectorAll(".report-print-btn").forEach((btn) => btn.remove());
  printHtml(clone.innerHTML, title || "تقرير");
};

function renderChart(data) {
  if (app.chart) app.chart.destroy();
  app.chart = new Chart($("monthlyChart"), { type: "bar", data: { labels: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"], datasets: [{ label: "الإيرادات الشهرية (ج.م)", data }] }, options: { responsive: true } });
}

function bindSettings() {
  $("settingsForm").addEventListener("submit", (e) => {
    e.preventDefault();
    app.state.settings.orgName = $("orgName").value.trim() || app.state.settings.orgName;
    app.state.settings.orgPhone = $("orgPhone").value.trim() || app.state.settings.orgPhone;
    app.state.settings.orgAddress = $("orgAddress").value.trim();
    app.state.settings.defaultInvoiceStyle = $("defaultInvoiceStyle").value;
    saveState();
  });
  $("logoInput").addEventListener("change", async (e) => {
    app.state.settings.logoBase64 = await toBase64(e.target.files[0]);
    saveState();
  });
  $("invoiceBgInput").addEventListener("change", async (e) => {
    app.state.settings.invoiceBgBase64 = await toBase64(e.target.files[0]);
    saveState();
  });
  if ($("chooseBackupPathBtn")) {
    $("chooseBackupPathBtn").addEventListener("click", chooseBackupDirectory);
  }
}

function bindUsersManagement() {
  if (!$("userForm")) return;
  $("userForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (getCurrentRole() !== "manager") return alert("هذه الصلاحية متاحة للمدير فقط");
    const uid = $("userId").value || id("usr");
    const username = normalizeDigits($("userUsername").value.trim());
    const password = normalizeDigits($("userPassword").value.trim());
    const role = $("userRole").value;
    if (!username || !password) return alert("أدخل اسم مستخدم وكلمة مرور");
    const duplicate = app.state.users.find((u) => u.username === username && u.id !== uid);
    if (duplicate) return alert("اسم المستخدم مستخدم بالفعل");
    const payload = { id: uid, username, password, role };
    const idx = app.state.users.findIndex((u) => u.id === uid);
    if (idx >= 0) app.state.users[idx] = payload;
    else app.state.users.push(payload);
    $("userForm").reset();
    $("userId").value = "";
    saveState();
  });
}

function renderUsersTable() {
  if (!$("usersTable")) return;
  if (getCurrentRole() !== "manager") {
    $("usersTable").innerHTML = "<tr><td colspan='3'>هذا القسم متاح للمدير فقط</td></tr>";
    return;
  }
  const roleMap = { manager: "مدير", sales: "موظف مبيعات", accountant: "محاسب" };
  $("usersTable").innerHTML =
    app.state.users
      .map(
        (u) => `<tr>
          <td>${u.username}</td>
          <td>${roleMap[u.role] || u.role}</td>
          <td>
            <button class="btn secondary" onclick="window.kiroEditUser('${u.id}')">تعديل</button>
            <button class="btn danger" onclick="window.kiroDeleteUser('${u.id}')">حذف</button>
          </td>
        </tr>`
      )
      .join("") || "<tr><td colspan='3'>لا توجد مستخدمين</td></tr>";
}

function bindSync() {
  $("syncStatus").textContent = "حالة المحلية فقط (بدون Firebase).";
  if (channel) {
    channel.onmessage = (e) => {
      if (e.data?.type === "state-updated") {
        app.state = loadState();
        renderAll();
      }
    };
  }
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY) {
      app.state = loadState();
      renderAll();
    }
  });
}

function getCurrentRole() {
  return app.currentUser?.role || "manager";
}

function canAccessSection(role, sectionId) {
  if (role === "manager") return true;
  const salesAllowed = new Set(["dashboard", "sales", "invoices", "salesReturns", "invoiceReturns", "fawry", "customers", "records", "sync"]);
  const accountantAllowed = new Set(["dashboard", "invoices", "customers", "records", "reports", "sync"]);
  if (role === "sales") return salesAllowed.has(sectionId);
  if (role === "accountant") return accountantAllowed.has(sectionId);
  return false;
}

function renderCurrentUserBadge() {
  if (!$("currentUserBadge")) return;
  const roleMap = { manager: "مدير", sales: "موظف مبيعات", accountant: "محاسب" };
  const username = app.currentUser?.username || "-";
  const role = roleMap[app.currentUser?.role] || app.currentUser?.role || "-";
  $("currentUserBadge").textContent = `${username} • ${role}`;
}

function renderLoginLogo() {
  if (!$("loginLogo")) return;
  const logo = app.state.settings.logoBase64 || "";
  if (logo) {
    $("loginLogo").src = logo;
    $("loginLogo").classList.remove("hidden");
    if ($("sidebarLogo")) {
      $("sidebarLogo").src = logo;
      $("sidebarLogo").classList.remove("hidden");
    }
  } else {
    $("loginLogo").removeAttribute("src");
    $("loginLogo").classList.add("hidden");
    if ($("sidebarLogo")) {
      $("sidebarLogo").removeAttribute("src");
      $("sidebarLogo").classList.add("hidden");
    }
  }
}

function renderBuildStamp() {
  if (!$("appFooter")) return;
  const org = app.state.settings.orgName || "كيرو للصحية";
  $("appFooter").textContent = `© جميع الحقوق محفوظة لمؤسسة ${org} 2026`;
}

function renderAll() {
  const orgName = app.state.settings.orgName || "نظام كيرو للأدوات الصحية";
  document.title = orgName;
  $("sidebarOrgName").textContent = orgName;
  if ($("loginOrgName")) $("loginOrgName").textContent = orgName;
  $("sidebarOrgPhone").textContent = app.state.settings.orgPhone || "-";
  renderLoginLogo();
  renderBuildStamp();
  renderKpis();
  renderSelectors();
  renderInventory();
  renderCustomers();
  renderWarehouses();
  renderRecords();
  renderSettings();
  renderUsersTable();
  renderCurrentUserBadge();
  ["sales", "invoices", "salesReturns", "invoiceReturns", "fawry"].forEach(renderTemp);
}

function renderKpis() {
  const products = app.state.products.length;
  const stockValue = app.state.products.reduce((a, p) => a + p.qty * p.costPrice, 0);
  const role = getCurrentRole();
  const canViewCommercial = role !== "sales";
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const todaySales = [...app.state.sales, ...app.state.invoices, ...app.state.fawrySales].filter((x) => x.date.startsWith(today)).reduce((a, b) => a + (b.total || 0), 0);
  const debt = app.state.customers.reduce((a, c) => a + (c.debt || 0), 0);
  const topSelling = buildTopProducts([...app.state.sales, ...app.state.invoices, ...app.state.fawrySales]).slice(0, 8);
  const dailyProfit = calcProfitTotal((dt) => String(dt || "").startsWith(today));
  const monthlyProfit = calcProfitTotal((dt) => {
    const d = new Date(dt);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  });
  const yearlyProfit = calcProfitTotal((dt) => {
    const d = new Date(dt);
    return d.getFullYear() === now.getFullYear();
  });
  const totalProfitAllTime = calcProfitTotal(() => true);
  const byWarehouse = (app.state.warehouses || []).map((w) => {
    const rows = app.state.products.filter((p) => p.warehouseId === w.id);
    const itemCount = rows.length;
    const lowProducts = rows.filter((p) => Number(p.qty || 0) <= 5);
    const lowCount = lowProducts.length;
    const commercialValue = rows.reduce((a, p) => a + Number(p.qty || 0) * Number(p.costPrice || 0), 0);
    return { id: w.id, name: w.name, itemCount, lowCount, lowProducts, commercialValue };
  });
  const warehouseCards = byWarehouse
    .map((w) => `<div class="kpi-card"><h4>عدد الأصناف - ${w.name}</h4><strong>${w.itemCount}</strong></div>`)
    .join("");
  const warehouseCommercialCards = canViewCommercial
    ? byWarehouse.map((w) => `<div class="kpi-card"><h4>القيمة التجارية - ${w.name}</h4><strong>${money(w.commercialValue)}</strong></div>`).join("")
    : "";
  const lowStockCards = byWarehouse
    .filter((w) => w.lowCount > 0)
    .map(
      (w) => `<button type="button" class="kpi-card low-stock-card-btn" onclick="window.kiroShowLowStock('${w.id}')">
        <h4>منخفض المخزون (≤ 5) - ${w.name}</h4>
        <strong>${w.lowCount}</strong>
        <small>اضغط لعرض التفاصيل</small>
      </button>`
    )
    .join("");
  $("kpiGrid").innerHTML = `
    <div class="kpi-card"><h4>عدد المنتجات</h4><strong>${products}</strong></div>
    ${canViewCommercial ? `<div class="kpi-card"><h4>قيمة المخزون التجارية</h4><strong>${money(stockValue)}</strong></div>` : ""}
    <div class="kpi-card"><h4>مبيعات اليوم</h4><strong>${money(todaySales)}</strong></div>
    <div class="kpi-card"><h4>إجمالي المديونيات</h4><strong>${money(debt)}</strong></div>
    <button type="button" class="kpi-card profit-card-btn" onclick="window.kiroShowProfitDetails('day')">
      <h4>مكسب اليوم</h4>
      <strong>${money(dailyProfit)}</strong>
      <small>اضغط لعرض الفواتير/العمليات</small>
    </button>
    <button type="button" class="kpi-card profit-card-btn" onclick="window.kiroShowProfitDetails('month')">
      <h4>مكسب الشهر</h4>
      <strong>${money(monthlyProfit)}</strong>
      <small>اضغط لعرض الفواتير/العمليات</small>
    </button>
    <button type="button" class="kpi-card profit-card-btn" onclick="window.kiroShowProfitDetails('year')">
      <h4>مكسب السنة</h4>
      <strong>${money(yearlyProfit)}</strong>
      <small>اضغط لعرض الفواتير/العمليات</small>
    </button>
    <button type="button" class="kpi-card profit-card-btn" onclick="window.kiroShowProfitDetails('all')">
      <h4>إجمالي الأرباح (منذ البداية)</h4>
      <strong>${money(totalProfitAllTime)}</strong>
      <small>اضغط لعرض كافة العمليات</small>
    </button>
    ${warehouseCards}
    ${warehouseCommercialCards}
    ${lowStockCards}
    <div class="kpi-card">
      <h4>أكثر المنتجات مبيعًا</h4>
      <ul class="tag-list">
        ${
          topSelling.length
            ? topSelling.map((p) => `<li>${p.name} (${p.qty})</li>`).join("")
            : "<li>لا توجد مبيعات كافية</li>"
        }
      </ul>
    </div>
  `;
}

function renderSelectors() {
  const wh = app.state.warehouses.map((w) => `<option value="${w.id}">${w.name}</option>`).join("");
  $("productWarehouse").innerHTML = wh;
  $("quickProductWarehouse").innerHTML = wh;
  $("transferFrom").innerHTML = wh;
  $("transferTo").innerHTML = wh;
  ["sales", "invoices", "salesReturns", "invoiceReturns", "fawry"].forEach((s) => {
    const select = $(`${s}Warehouse`);
    if (select) select.innerHTML = wh;
  });
  $("productWarehouse").value = app.inventoryViewWarehouseId || getShowroomWarehouseId();
  renderTransferProducts();
  if ($("debtCustomerHints")) {
    $("debtCustomerHints").innerHTML = app.state.customers
      .map((c) => `<option value="${c.name}"></option><option value="${c.phone || ""}"></option>`)
      .join("");
  }
  ["sales", "invoices", "salesReturns", "invoiceReturns", "fawry"].forEach((sectionId) => {
    const list = $(`${sectionId}CustomersList`);
    if (list) {
      list.innerHTML = app.state.customers
        .map((c) => `<option value="${c.name}"></option><option value="${c.phone || ""}"></option>`)
        .join("");
    }
  });
  renderProductHints();
}

function renderProductHints() {
  ["sales", "invoices", "salesReturns", "invoiceReturns", "fawry"].forEach((sectionId) => {
    updateProductHintsForSection(sectionId, $(`${sectionId}Barcode`)?.value || "");
    const warehouseSelect = $(`${sectionId}Warehouse`);
    if (warehouseSelect && !warehouseSelect.dataset.hintsBound) {
      warehouseSelect.addEventListener("change", renderProductHints);
      warehouseSelect.dataset.hintsBound = "1";
    }
  });
}

function updateNamedProductHints(listId, rawQuery) {
  const list = $(listId);
  if (!list) return;
  const query = normalizeHintText(rawQuery);
  let ranked;
  if (query) {
    const prefixMatches = app.state.products
      .filter((p) => productStartsWithQuery(query, p))
      .sort((a, b) => scoreProductForHint(query, b) - scoreProductForHint(query, a) || Number(b.qty || 0) - Number(a.qty || 0))
      .slice(0, 25);
    const otherMatches = app.state.products
      .filter((p) => !productStartsWithQuery(query, p) && scoreProductForHint(query, p) > 0)
      .sort((a, b) => scoreProductForHint(query, b) - scoreProductForHint(query, a) || Number(b.qty || 0) - Number(a.qty || 0))
      .slice(0, 25 - prefixMatches.length);
    ranked = [...prefixMatches, ...otherMatches];
  } else {
    ranked = app.state.products.slice(0, 30);
  }
  list.innerHTML = ranked
    .map((p) => `<option value="${p.name}" label="الكمية: ${p.qty} | الباركود: ${p.barcode}"></option>`)
    .join("");
}

function bindSmartSuggestInput(inputId, getProducts, onPick) {
  if (!ENABLE_SMART_SUGGEST) return;
  const input = $(inputId);
  if (!input || input.dataset.smartBound === "1") return;
  input.dataset.smartBound = "1";
  const panel = document.createElement("div");
  panel.className = "smart-suggest hidden";
  document.body.appendChild(panel);
  smartSuggestPanels[inputId] = panel;

  const position = () => {
    const r = input.getBoundingClientRect();
    panel.style.left = `${r.left}px`;
    panel.style.top = `${r.bottom + 4}px`;
    panel.style.width = `${r.width}px`;
  };
  const close = () => {
    panel.classList.add("hidden");
    panel.innerHTML = "";
  };
  const render = () => {
    const q = input.value.trim();
    if (!q) return close();
    const products = getProducts() || [];
    
    const ranked = products
      .map((p) => ({ p, score: scoreProductForHint(q, p) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.p.qty || 0) - Number(a.p.qty || 0))
      .slice(0, 15)
      .map((item) => item.p);

    if (!ranked.length) return close();
    panel.innerHTML = ranked
      .map((p) => `<button type="button" class="smart-suggest-item" data-name="${escapeHtmlAttr(p.name)}"><span>${p.name}</span><small>الكمية: ${p.qty} | الباركود: ${p.barcode}</small></button>`)
      .join("");
    position();
    panel.classList.remove("hidden");
  };

  input.addEventListener("input", render);
  input.addEventListener("focus", render);
  input.addEventListener("blur", () => setTimeout(close, 120));
  panel.addEventListener("mousedown", (e) => e.preventDefault());
  panel.addEventListener("click", (e) => {
    const btn = e.target.closest(".smart-suggest-item");
    if (!btn) return;
    input.value = btn.dataset.name || "";
    if (typeof onPick === "function") {
      const picked = (getProducts() || []).find((p) => p.name === input.value);
      if (picked) onPick(picked);
    }
    close();
  });
  window.addEventListener("resize", () => {
    if (!panel.classList.contains("hidden")) position();
  });
  window.addEventListener("scroll", () => {
    if (!panel.classList.contains("hidden")) position();
  });
}

function escapeHtmlAttr(v) {
  return String(v || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function updateProductHintsForSection(sectionId, rawQuery) {
  const list = $(`${sectionId}ProductHints`);
  if (!list) return;
  const wh = sectionId === "fawry" ? "" : $(`${sectionId}Warehouse`)?.value || app.state.warehouses[0]?.id;
  const candidates = app.state.products.filter((p) => !wh || p.warehouseId === wh);
  const q = rawQuery.trim();

  let ranked;
  if (!q) {
    ranked = candidates.slice(0, 30);
  } else {
    ranked = candidates
      .map((p) => ({ p, score: scoreProductForHint(q, p) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.p.qty || 0) - Number(a.p.qty || 0))
      .slice(0, 30)
      .map((item) => item.p);
  }

  list.innerHTML = ranked
    .map((p) => `<option value="${p.name}" label="الكمية: ${p.qty} | الباركود: ${p.barcode}"></option><option value="${p.barcode}" label="${p.name} | الكمية: ${p.qty}"></option>`)
    .join("");
}

function normalizeDigits(value) {
  const hindi = [/٠/g, /١/g, /٢/g, /٣/g, /٤/g, /٥/g, /٦/g, /٧/g, /٨/g, /٩/g];
  let s = String(value || "");
  for (let i = 0; i < 10; i++) {
    s = s.replace(hindi[i], i);
  }
  return s;
}

function normalizeHintText(v) {
  if (!v) return "";
  return normalizeDigits(String(v).toLowerCase())
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^a-z0-9\u0600-\u06ff\s\-\/\.]/g, "") // Keep alphanumeric, arabic, space, and some symbols
    .replace(/\s+/g, " ") // Collapse multiple spaces to one
    .trim();
}

function scoreProductForHint(query, product) {
  const q = normalizeHintText(query);
  if (!q) return 0;
  
  const name = normalizeHintText(product.name || "");
  const barcode = normalizeHintText(product.barcode || "");

  // Priority 1: Exact matches
  if (barcode === q) return 1000;
  if (name === q) return 950;

  // Priority 2: Starts with
  if (barcode.startsWith(q)) return 900;
  if (name.startsWith(q)) return 850;

  // Priority 3: Contains
  if (name.includes(q)) return 700;
  if (barcode.includes(q)) return 650;

  return 0;
}

function productStartsWithQuery(query, product) {
  const q = normalizeHintText(query);
  if (!q) return false;
  const name = normalizeHintText(product.name || "");
  const barcode = normalizeHintText(product.barcode || "");
  return name.startsWith(q) || barcode.startsWith(q);
}

// Remove softenArabic as it's too fuzzy
function isSubsequence(a, b) {
  let i = 0;
  for (let j = 0; j < b.length && i < a.length; j += 1) if (a[i] === b[j]) i += 1;
  return i === a.length;
}

function renderTransferProducts() {
  const from = $("transferFrom").value || app.state.warehouses[0]?.id;
  $("transferProduct").innerHTML = app.state.products.filter((p) => p.warehouseId === from).map((p) => `<option value="${p.id}">${p.name} - ${p.qty}</option>`).join("");
}

function renderSettings() {
  $("orgName").value = app.state.settings.orgName || "";
  $("orgPhone").value = app.state.settings.orgPhone || "";
  $("orgAddress").value = app.state.settings.orgAddress || "";
  $("defaultInvoiceStyle").value = app.state.settings.defaultInvoiceStyle || "classic";
  if ($("backupPathDisplay")) {
    $("backupPathDisplay").value = app.state.settings.backupDirName || "مسار نسخة الاحتياطي غير محدد";
  }
}

function setupModals() {
  $("closeBarcodeModal").addEventListener("click", () => hide("barcodeModal"));
  $("printBarcodeBtn").addEventListener("click", () => {
    const qty = Number($("barcodePrintQty").value || 1);
    const content = $("barcodePrintArea").innerHTML;
    let finalHtml = "";
    for (let i = 0; i < qty; i++) {
      finalHtml += `<div style="display: inline-block; padding: 10px; border: 1px dashed #ccc; margin: 5px; text-align: center;">${content}</div>`;
    }
    printHtml(finalHtml, "طباعة باركود", { includeOrgHeader: false });
  });
  $("closeQuickAdd").addEventListener("click", () => hide("quickAddModal"));
  $("closeRecordDetails").addEventListener("click", () => {
    hide("recordDetailsModal");
    hide("printRecordDetails");
  });
  $("printRecordDetails").addEventListener("click", () => {
    const html = $("recordDetailsBody").innerHTML;
    const title = $("recordDetailsTitle").textContent;
    printHtml(html, title);
  });
  if ($("closeLowStockModal")) $("closeLowStockModal").addEventListener("click", () => hide("lowStockModal"));
  if ($("closeProfitModal")) $("closeProfitModal").addEventListener("click", () => hide("profitModal"));
  $("idleStay").addEventListener("click", () => {
    hide("idleModal");
    restartIdle();
  });
  $("idleLogoutNow").addEventListener("click", forceLogout);
  $("closeScannerBtn").addEventListener("click", closeScanner);

  $("closeEditProductModal").addEventListener("click", () => hide("editProductModal"));
  $("editProductForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const pid = $("editProductId").value;
    const p = app.state.products.find((x) => x.id === pid);
    if (!p) return;

    p.name = $("editProductName").value.trim();
    p.barcode = $("editProductBarcode").value.trim();
    p.qty = Number($("editProductQty").value || 0);
    p.salePrice = Number($("editProductSalePrice").value || 0);
    p.costPrice = Number($("editProductCostPrice").value || 0);
    p.warehouseId = $("editProductWarehouse").value;

    saveState();
    hide("editProductModal");
    renderInventory();
    renderKpis();
    alert("تم تحديث بيانات المنتج بنجاح");
  });
}

function setupIdle() {
  ["mousemove", "keydown", "click", "touchstart", "scroll"].forEach((ev) => window.addEventListener(ev, restartIdle, { passive: true }));
  restartIdle();
}

function restartIdle() {
  clearTimeout(app.idle.warn);
  clearTimeout(app.idle.logout);
  clearInterval(app.idle.tick);
  hide("idleModal");
  app.idle.warn = setTimeout(showIdleWarning, IDLE_WARNING_AFTER_MS);
}

function showIdleWarning() {
  app.idle.remaining = IDLE_COUNTDOWN_SECONDS;
  $("idleCountdown").textContent = String(IDLE_COUNTDOWN_SECONDS);
  show("idleModal");
  app.idle.tick = setInterval(() => {
    app.idle.remaining -= 1;
    $("idleCountdown").textContent = String(app.idle.remaining);
    if (app.idle.remaining <= 0) {
      clearInterval(app.idle.tick);
      forceLogout();
    }
  }, 1000);
  app.idle.logout = setTimeout(forceLogout, IDLE_COUNTDOWN_SECONDS * 1000);
}

async function openScanner(sectionId) {
  app.scanner.sectionId = sectionId;
  $("scannerTitle").textContent = "قراءة الباركود بالكاميرا";
  $("scannerStatus").textContent = "جاري تشغيل الكاميرا...";
  show("scannerModal");

  if (!navigator.mediaDevices?.getUserMedia) {
    $("scannerStatus").textContent = "المتصفح لا يدعم فتح الكاميرا.";
    return;
  }

  try {
    app.scanner.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    const video = $("scannerVideo");
    video.srcObject = app.scanner.stream;
    await video.play();

    if ("BarcodeDetector" in window) {
      app.scanner.detector = new BarcodeDetector({
        formats: ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "qr_code"],
      });
      $("scannerStatus").textContent = "مجهز الكاميرا لطلب الباركود...";
      scanLoop();
    } else {
      $("scannerStatus").textContent = "هذا المتصفح لا يدعم القراءة التلقائية. جرب Chrome حديث.";
    }
  } catch {
    $("scannerStatus").textContent = "تعذر تشغيل الكاميرا. تأكد من السماح بالوصول.";
  }
}

function scanLoop() {
  const video = $("scannerVideo");
  if (!app.scanner.detector || !video || video.readyState < 2) {
    app.scanner.raf = requestAnimationFrame(scanLoop);
    return;
  }

  app.scanner.detector
    .detect(video)
    .then((codes) => {
      const now = Date.now();
      if (codes?.length && now - app.scanner.lastScanAt > 900) {
        const value = String(codes[0].rawValue || "").trim();
        if (value && app.scanner.sectionId === "inventory" && $("inventorySearch")) {
          $("inventorySearch").value = value;
          app.scanner.lastScanAt = now;
          $("scannerStatus").textContent = `تم قراءة: ${value}`;
          renderInventory();
          closeScanner();
          return;
        }
        if (value && app.scanner.sectionId && $(`${app.scanner.sectionId}Barcode`)) {
          $(`${app.scanner.sectionId}Barcode`).value = value;
          app.scanner.lastScanAt = now;
          $("scannerStatus").textContent = `تم قراءة: ${value}`;
          closeScanner();
          return;
        }
      }
      app.scanner.raf = requestAnimationFrame(scanLoop);
    })
    .catch(() => {
      app.scanner.raf = requestAnimationFrame(scanLoop);
    });
}

function closeScanner() {
  if (app.scanner.raf) cancelAnimationFrame(app.scanner.raf);
  app.scanner.raf = null;
  if (app.scanner.stream) {
    app.scanner.stream.getTracks().forEach((t) => t.stop());
    app.scanner.stream = null;
  }
  const video = $("scannerVideo");
  if (video) video.srcObject = null;
  app.scanner.detector = null;
  app.scanner.sectionId = null;
  hide("scannerModal");
}

async function exportJson() {
  const stamp = new Date().toISOString().replace(/[:]/g, "-").replace("T", "_").slice(0, 19);
  const fileName = `kiro_backup_${stamp}.json`;
  const data = JSON.stringify(app.state, null, 2);

  if (app.backupDirHandle && typeof app.backupDirHandle.getFileHandle === "function") {
    try {
      if (typeof app.backupDirHandle.requestPermission === "function") {
        const permission = await app.backupDirHandle.requestPermission({ mode: "readwrite" });
        if (permission !== "granted") throw new Error("permission-denied");
      }
      const fileHandle = await app.backupDirHandle.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(data);
      await writable.close();
      alert(`تم حفظ نسخة احتياطية داخل: ${app.state.settings.backupDirName}`);
      return;
    } catch {
      app.backupDirHandle = null;
      alert("تعذر الحفظ في المسار المحدد. ستحاول التحميل بالطريقة العادية.");
    }
  }

  const blob = new Blob([data], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

async function chooseBackupDirectory() {
  if (typeof window.showDirectoryPicker !== "function") {
    alert("المتصفح الحالي لا يدعم اختيار مجلد حفظ مباشر. استخدم التصدير العادي.");
    return;
  }
  try {
    const handle = await window.showDirectoryPicker({ mode: "readwrite" });
    app.backupDirHandle = handle;
    app.state.settings.backupDirName = handle?.name || "";
    saveState();
    alert(`تم تحديد مسار نسخة الاحتياطية: ${app.state.settings.backupDirName}`);
  } catch {
    // User cancelled folder picker.
  }
}

function importJson(e) {
  const f = e.target.files?.[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      app.state = { ...defaults(), ...JSON.parse(r.result) };
      saveState();
      alert("تم الاستيراد بنجاح");
    } catch {
      alert("ملف غير صالح");
    }
  };
  r.readAsText(f);
}

function printSection(sectionId, title) {
  let items = app.temp[sectionId] || [];
  let sub = items.reduce((a, b) => a + b.qty * b.price, 0);
  let dType = $(`${sectionId}DiscountType`)?.value || "none";
  let dVal = Number($(`${sectionId}DiscountValue`)?.value || 0);
  let after = discount(sub, dType, dVal);
  let paid = Number($(`${sectionId}PaidAmount`)?.value || 0);
  let remaining = Math.max(0, after - paid);
  let status = $(`${sectionId}PaymentStatus`)?.value || "-";

  // If cart is empty, print the latest saved transaction for this section.
  if (!items.length) {
    const target = sectionStoreKey(sectionId);
    const last = (app.state[target] || [])[app.state[target].length - 1];
    if (last) {
      items = last.items || [];
      sub = Number(last.subtotal || 0);
      dType = last.discountType || "none";
      dVal = Number(last.discountValue || 0);
      after = Number(last.total || 0);
      paid = Number(last.paidAmount || 0);
      remaining = Number(last.remainingAmount || 0);
      status = last.paymentStatus || "-";
    } else {
      return alert("لا توجد معاملات للطباعة.");
    }
  }

  const entryToPrint = {
    id: id("prt_tx"),
    date: nowISO(),
    items,
    subtotal: sub,
    discountType: dType,
    discountValue: dVal,
    total: after,
    paidAmount: paid,
    remainingAmount: remaining,
    paymentStatus: status,
    customerName: "عميل",
  };
  const html = buildTransactionPrintHtml(entryToPrint, title);
  app.state.printLogs.push({ id: id("prt"), title, sectionId, date: nowISO() });
  saveState();
  printHtml(html, title, { includeOrgHeader: false });
}

function printRecord(type, rid) {
  const entry = (app.state[type] || []).find((x) => x.id === rid);
  if (!entry) return alert("العملية غير موجودة");
  const titleMap = {
    sales: "مبيعات نقدية",
    invoices: "فاتورة",
    archivedInvoices: "أرشيف فاتورة",
    salesReturns: "مرتجع مبيعات",
    invoiceReturns: "مرتجع فاتورة",
    fawrySales: "مبيعات فوري",
  };
  const title = titleMap[type] || "عملية";
  const html = buildTransactionPrintHtml(entry, title);
  app.state.printLogs.push({ id: id("prt"), title: `سجل ${title}`, sectionId: type, date: nowISO() });
  saveState();
  printHtml(html, title, { includeOrgHeader: false });
}

function buildTransactionPrintHtml(entry, title) {
  const items = entry.items || [];
  const sub = Number(entry.subtotal || 0);
  const dType = entry.discountType || "none";
  const dVal = Number(entry.discountValue || 0);
  const total = Number(entry.total || 0);
  const paid = Number(entry.paidAmount || 0);
  const remaining = Number(entry.remainingAmount || 0);
  const status = entry.paymentStatus || "-";
  const dLabel = dType === "percent" ? `${dVal}%` : dType === "fixed" ? money(dVal) : "بدون";
  const invoiceLine = entry.invoiceNumber
    ? `<p><strong>رقم الفاتورة:</strong> ${entry.invoiceNumber}</p>`
    : entry.salesNumber
    ? `<p><strong>رقم عملية المبيعات:</strong> ${entry.salesNumber}</p>`
    : "";
  const rows = items.map((i) => `<tr><td>${i.productName}</td><td>${i.qty}</td><td>${money(i.price)}</td><td>${money(i.qty * i.price)}</td></tr>`).join("");
  const logo = app.state.settings.logoBase64 ? `<img src="${app.state.settings.logoBase64}" alt="logo" style="width:56px;height:56px;object-fit:contain;border-radius:8px;border:1px solid #ccc;" />` : "";
  const address = app.state.settings.orgAddress ? `<p><strong>العنوان:</strong> ${app.state.settings.orgAddress}</p>` : "";
  return `<div style="position:relative;padding:16px;box-sizing:border-box;">
    <div style="position:relative">
      <div style="display:flex;gap:10px;align-items:center;justify-content:space-between;">
        <div>${logo}</div>
        <div style="text-align:right;flex:1;">
          <h2 style="margin:0 0 6px;">${app.state.settings.orgName}</h2>
          <p style="margin:2px 0;"><strong>الهاتف:</strong> ${app.state.settings.orgPhone}</p>
          ${address}
        </div>
      </div>
      <h3>${title}</h3>
      ${invoiceLine}
      <p><strong>العميل:</strong> ${entry.customerName || "عميل غير محدد"} - <strong>التاريخ:</strong> ${fmtDate(entry.date || nowISO())}</p>
      <table border="1" cellpadding="6" cellspacing="0" width="100%">
        <tr><th>المنتجات</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>${rows}
      </table>
      <hr/>
      <p><strong>المبلغ الكلي:</strong> ${money(sub)}</p>
      <p><strong>الخصم:</strong> ${dLabel}</p>
      <p><strong>بعد الخصم:</strong> ${money(total)}</p>
      <p><strong>حالة الدفع:</strong> ${status}</p>
      <p><strong>المدفوع:</strong> ${money(paid)}</p>
      <p><strong>المتبقي:</strong> ${money(remaining)}</p>
      <h3>الإجمالي النهائي: ${money(total)}</h3>
    </div>
  </div>`;
}

function sectionStoreKey(sectionId) {
  const map = {
    sales: "sales",
    invoices: "invoices",
    salesReturns: "salesReturns",
    invoiceReturns: "invoiceReturns",
    fawry: "fawrySales",
  };
  return map[sectionId] || "invoices";
}

function printHtml(html, title, opts = {}) {
  const { includeOrgHeader = true } = opts;
  const logo = app.state.settings.logoBase64 ? `<img src="${app.state.settings.logoBase64}" alt="logo" style="width:44px;height:44px;object-fit:contain;border-radius:8px;border:1px solid #ccc;" />` : "";
  const address = app.state.settings.orgAddress ? `<span><strong>العنوان:</strong> ${app.state.settings.orgAddress}</span>` : "";
  const orgHeader = includeOrgHeader
    ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;border-bottom:1px solid #ddd;padding-bottom:8px;">
         <div>${logo}</div>
         <div style="text-align:right;flex:1;">
           <div style="font-size:18px;font-weight:700;">${app.state.settings.orgName || ""}</div>
           <div style="font-size:13px;display:flex;gap:10px;flex-wrap:wrap;">
             <span><strong>الهاتف:</strong> ${app.state.settings.orgPhone || "-"}</span>
             ${address}
           </div>
         </div>
       </div>`
    : "";
  
  const watermark = app.state.settings.invoiceBgBase64
    ? `<img src="${app.state.settings.invoiceBgBase64}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:fill;opacity:.3;pointer-events:none;" />`
    : "";

  const w = window.open("", "_blank", "width=1000,height=700");
  w.document.write(`<!doctype html><html dir="rtl"><head><title>${title}</title><style>
    @page { size: A4; margin: 0; }
    * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body { margin: 0; padding: 0; background: #fff; }
    .print-page {
      width: 210mm;
      min-height: 297mm;
      box-sizing: border-box;
      padding: 10mm;
      margin: 0 auto;
      overflow: hidden;
      position: relative;
    }
    .print-content { position: relative; z-index: 1; }
  </style></head><body><div class="print-page">${watermark}<div class="print-content">${orgHeader}${html}</div></div></body></html>`);
  w.document.close();
  w.focus();
  w.print();
}

function showRecordDetails(type, rid) {
  const r = (app.state[type] || []).find((x) => x.id === rid);
  if (!r) return;
  const dLabel =
    r.discountType === "percent"
      ? `${Number(r.discountValue || 0)}%`
      : r.discountType === "fixed"
      ? money(Number(r.discountValue || 0))
      : "بدون";
  $("recordDetailsTitle").textContent = "تفاصيل العملية";
  hide("printRecordDetails");
  $("recordDetailsBody").innerHTML = `
    ${
      r.invoiceNumber
        ? `<p><strong>رقم الفاتورة:</strong> ${r.invoiceNumber}</p>`
        : r.salesNumber
        ? `<p><strong>رقم عملية المبيعات:</strong> ${r.salesNumber}</p>`
        : ""
    }
    <p><strong>العميل:</strong> ${r.customerName}</p>
    <p><strong>التاريخ:</strong> ${fmtDate(r.date)}</p>
    <p><strong>المبلغ الكلي:</strong> ${money(r.subtotal || 0)}</p>
    <p><strong>الخصم:</strong> ${dLabel}</p>
    <p><strong>بعد الخصم:</strong> ${money(r.total || 0)}</p>
    <p><strong>المدفوع:</strong> ${money(r.paidAmount || 0)}</p>
    <p><strong>المتبقي:</strong> ${money(r.remainingAmount || 0)}</p>
    <p><strong>الحالة:</strong> ${r.paymentStatus || "-"}</p>
    <div class="table-wrap"><table><thead><tr><th>المنتجات</th><th>الكمية</th><th>السعر</th></tr></thead><tbody>${(r.items || []).map((i) => `<tr><td>${i.productName}</td><td>${i.qty}</td><td>${money(i.price)}</td></tr>`).join("")}</tbody></table></div>
  `;
  show("recordDetailsModal");
}

function deleteRecord(type, rid) {
  const i = (app.state[type] || []).findIndex((x) => x.id === rid);
  if (i < 0) return;
  const row = app.state[type][i];
  const restore = confirm("هل تريد إعادة الكميات إلى المخزون قبل الحذف");
  if (restore && ["sales", "invoices"].includes(type)) {
    (row.items || []).forEach((it) => {
      const p = app.state.products.find((x) => x.id === it.productId);
      if (p) p.qty += it.qty;
    });
  }
  app.state[type].splice(i, 1);
  saveState();
}

function discount(sub, t, v) {
  if (t === "percent") return Math.max(0, sub - sub * (v / 100));
  if (t === "fixed") return Math.max(0, sub - v);
  return sub;
}

function nextInvoiceNumber() {
  app.state.invoiceCounter = Number(app.state.invoiceCounter || 0) + 1;
  return app.state.invoiceCounter;
}

function nextSalesNumber() {
  app.state.salesCounter = Number(app.state.salesCounter || 0) + 1;
  return app.state.salesCounter;
}

function findCustomerByNameOrPhone(value) {
  const v = normalizeDigits(String(value || "").trim().toLowerCase());
  if (!v) return null;
  return (
    app.state.customers.find((c) => normalizeDigits(String(c.name || "").trim().toLowerCase()) === v) ||
    app.state.customers.find((c) => normalizeDigits(String(c.phone || "").trim().toLowerCase()) === v) ||
    null
  );
}

function defaultAdminUser() {
  return { id: "u-admin", username: "1234", password: "1234", role: "manager" };
}

function sanitizeUsers(users) {
  if (!Array.isArray(users)) return [];
  const allowedRoles = new Set(["manager", "sales", "accountant"]);
  return users
    .map((u) => ({
      id: String(u?.id || id("usr")),
      username: normalizeDigits(String(u?.username || "").trim()),
      password: normalizeDigits(String(u?.password || "").trim()),
      role: allowedRoles.has(String(u?.role || "")) ? String(u.role) : "sales",
    }))
    .filter((u) => u.username.length > 0 && u.password.length > 0);
}

function applyFieldLabels() {
  const controls = document.querySelectorAll(".form-grid input, .form-grid select, .form-grid textarea");
  controls.forEach((el) => {
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "hidden" || type === "file" || type === "button" || type === "submit" || type === "reset") return;
    if (!el.id) el.id = `fld_${Math.random().toString(36).slice(2, 8)}`;

    // Keep each label + control in one grid item so layout stays ordered.
    if (!el.parentElement?.classList.contains("field-wrap")) {
      const wrap = document.createElement("div");
      wrap.className = "field-wrap";
      el.parentNode.insertBefore(wrap, el);
      wrap.appendChild(el);
    }

    let lbl = el.parentElement.querySelector(`label.field-label[for="${el.id}"]`);
    if (!lbl) {
      lbl = document.createElement("label");
      lbl.className = "field-label";
      lbl.htmlFor = el.id;
      el.parentElement.insertBefore(lbl, el);
    }
    lbl.textContent = getFieldLabelText(el);
  });
}

function getFieldLabelText(el) {
  const placeholder = (el.getAttribute("placeholder") || "").trim();
  if (placeholder) return placeholder.replace(/\s*\(اختيار�\)\s*/g, "").trim();

  const byId = {
    productWarehouse: "المخزن",
    customerId: "معرف العميل",
    debtCustomerInput: "العميل",
    reportMonth: "الشهر",
    reportDate: "التاريخ",
    defaultInvoiceStyle: "شكل الفاتورة",
    transferFrom: "من مخزن",
    transferTo: "إلى مخزن",
    transferProduct: "المنتج",
    userUsername: "اسم المستخدم",
    userPassword: "كلمة المرور",
    userRole: "الدور",
  };
  if (byId[el.id]) return byId[el.id];

  const m = el.id.match(/^(sales|invoices|salesReturns|invoiceReturns|fawry)(CustomerInput|Customer|Warehouse|Barcode|Qty|Price|Method|PaymentStatus|PaidAmount|DiscountType|DiscountValue)$/);
  if (m) {
    const field = m[2];
    const map = {
      CustomerInput: "العميل (اسم/هاتف)",
      Customer: "العميل",
      Warehouse: "المخزن",
      Barcode: "اسم المنتج أو الكود",
      Qty: "الكمية",
      Price: "السعر",
      Method: "نوع السداد",
      PaymentStatus: "حالة الدفع",
      PaidAmount: "المبلغ المدفوع",
      DiscountType: "نوع الخصم",
      DiscountValue: "قيمة الخصم",
    };
    return map[field] || "غير محدد";
  }
  return "غير محدد";
}

function txName(sectionId) {
  return { sales: "مبيعات يومية", invoices: "فاتورة", salesReturns: "مرتجع مبيعات", invoiceReturns: "مرتجع فاتورة", fawry: "فوري" }[sectionId] || sectionId;
}

function genBarcode() {
  return String(Date.now()).slice(-12);
}

function showBarcode(code) {
  const p = app.state.products.find(x => x.barcode === code);
  const productName = p ? p.name : "";
  JsBarcode("#barcodeSvg", code, { width: 2, height: 60, displayValue: true });
  $("barcodeProductName").textContent = productName;
  $("barcodePrintQty").value = 1;
  show("barcodeModal");
}

function toBase64(file) {
  if (!file) return Promise.resolve("");
  return new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.readAsDataURL(file);
  });
}

function $(idv) {
  return document.getElementById(idv);
}
function id(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}_${Date.now().toString(36)}`;
}
function nowISO() {
  return new Date().toISOString();
}
function fmtDate(x) {
  return new Date(x).toLocaleString("ar-EG");
}
function money(v) {
  return `${Number(v || 0).toLocaleString("ar-EG", { maximumFractionDigits: 2 })} ج.م`;
}
function getShowroomWarehouseId() {
  const showroom = app.state.warehouses.find((w) => (w.name || "").trim() === "المعرض");
  return showroom?.id || app.state.warehouses[0]?.id || "";
}
function getWarehouseName(warehouseId) {
  return app.state.warehouses.find((w) => w.id === warehouseId)?.name || "غير محدد";
}
function show(idv) {
  $(idv).classList.remove("hidden");
}
function hide(idv) {
  $(idv).classList.add("hidden");
}

window.kiroEditProduct = (pid) => {
  const p = app.state.products.find((x) => x.id === pid);
  if (!p) return;
  
  // Fill the edit modal
  $("editProductId").value = p.id;
  $("editProductName").value = p.name;
  $("editProductBarcode").value = p.barcode;
  $("editProductQty").value = p.qty;
  $("editProductSalePrice").value = p.salePrice;
  $("editProductCostPrice").value = p.costPrice;
  
  // Fill warehouses select in edit modal
  const whSelect = $("editProductWarehouse");
  whSelect.innerHTML = app.state.warehouses.map(w => `<option value="${w.id}">${w.name}</option>`).join("");
  whSelect.value = p.warehouseId;

  show("editProductModal");
};
window.kiroDeleteProduct = (pid) => {
  if (!confirm("هل أنت متأكد من حذف المنتج؟")) return;
  app.state.products = app.state.products.filter((x) => x.id !== pid);
  saveState();
};
window.kiroPrintBarcode = showBarcode;
window.kiroRemoveTempItem = (sectionId, idx) => {
  app.temp[sectionId].splice(idx, 1);
  renderTemp(sectionId);
};
window.kiroEditCustomer = (cid) => {
  const c = app.state.customers.find((x) => x.id === cid);
  if (!c) return;
  $("customerId").value = c.id;
  $("customerName").value = c.name;
  $("customerPhone").value = c.phone || "";
  $("customerAddress").value = c.address || "";
  $("customerDebt").value = c.debt || 0;
};
window.kiroDeleteCustomer = (cid) => {
  if (!confirm("هل أنت متأكد من حذف العميل؟")) return;
  app.state.customers = app.state.customers.filter((x) => x.id !== cid);
  saveState();
};
window.kiroViewCustomerLedger = (cid) => {
  const c = app.state.customers.find((x) => x.id === cid);
  if (!c) return;
  $("recordDetailsTitle").textContent = "كشف حساب عميل";
  hide("printRecordDetails");
  $("recordDetailsBody").innerHTML = `
    <h4>${c.name}</h4>
    <p>الديون الحالية: ${money(c.debt || 0)}</p>
    <div class="inline-actions" style="margin-bottom:10px;">
      <button class="btn primary" onclick="window.kiroPrintCustomerReport('${c.id}')">طباعة تقرير كامل</button>
    </div>
    <div class="table-wrap"><table><thead><tr><th>المصدر</th><th>المبلغ</th><th>المدفوع</th><th>المتبقي</th><th>التاريخ</th><th>العملية</th></tr></thead>
    <tbody>${(c.ledger || [])
      .map((l) => {
        const hasTx = Boolean(findTransactionByLedger(l));
        return `<tr>
          <td>${l.type || "-"}</td>
          <td>${money(l.amount || 0)}</td>
          <td>${money(l.paidAmount || 0)}</td>
          <td>${money(l.remainingAmount || 0)}</td>
          <td>${fmtDate(l.date)}</td>
          <td>
            ${hasTx ? `<button class="btn secondary" onclick="window.kiroOpenLedgerTransaction('${c.id}','${l.id}')">عرض العملية</button>` : "-"}
            <button class="btn primary" onclick="window.kiroPrintLedgerItem('${c.id}','${l.id}')">طباعة</button>
          </td>
        </tr>`;
      })
      .join("")}</tbody></table></div>
  `;
  show("recordDetailsModal");
};
window.kiroShowRecordDetails = showRecordDetails;
window.kiroDeleteRecord = deleteRecord;
window.kiroPrintRecord = printRecord;
window.kiroOpenLedgerTransaction = (cid, lid) => {
  const c = app.state.customers.find((x) => x.id === cid);
  if (!c) return;
  const l = (c.ledger || []).find((x) => x.id === lid);
  if (!l) return;
  const tx = findTransactionByLedger(l);
  if (!tx) return alert("لا توجد عملية متاحة لهذه الحركة");
  showRecordDetails(tx.source, tx.entry.id);
};
window.kiroPrintLedgerItem = (cid, lid) => {
  const c = app.state.customers.find((x) => x.id === cid);
  if (!c) return;
  const l = (c.ledger || []).find((x) => x.id === lid);
  if (!l) return;
  const tx = findTransactionByLedger(l);
  if (tx) {
    const titleMap = {
      sales: "مبيعات يومية",
      invoices: "فاتورة",
      archivedInvoices: "أرشيف فاتورة",
      salesReturns: "مرتجع مبيعات",
      invoiceReturns: "مرتجع فاتورة",
      fawrySales: "مبيعات فوري",
    };
    const html = buildTransactionPrintHtml(tx.entry, titleMap[tx.source] || "عملية");
    printHtml(html, titleMap[tx.source] || "ط¹ظ…ظ„ية", { includeOrgHeader: false });
    return;
  }
  const html = buildCustomerLedgerItemPrintHtml(c, l);
  printHtml(html, "حركة عميل");
};
window.kiroPrintCustomerReport = (cid) => {
  const c = app.state.customers.find((x) => x.id === cid);
  if (!c) return;
  const html = buildCustomerReportPrintHtml(c);
  printHtml(html, "تقرير عميل");
};

function findTransactionByLedger(ledgerRow) {
  if (!ledgerRow?.refId) return null;
  const maps = [
    "sales",
    "invoices",
    "archivedInvoices",
    "salesReturns",
    "invoiceReturns",
    "fawrySales",
  ];
  if (ledgerRow.source && Array.isArray(app.state[ledgerRow.source])) {
    const direct = app.state[ledgerRow.source].find((x) => x.id === ledgerRow.refId);
    if (direct) return { source: ledgerRow.source, entry: direct };
  }
  for (const key of maps) {
    const found = (app.state[key] || []).find((x) => x.id === ledgerRow.refId);
    if (found) return { source: key, entry: found };
  }
  return null;
}

function buildCustomerLedgerItemPrintHtml(customer, row) {
  return `
    <div style="padding:12px;">
      <h3>حركة عميل</h3>
      <p><strong>العميل:</strong> ${customer.name}</p>
      <p><strong>المصدر:</strong> ${row.type || "-"}</p>
      <p><strong>التاريخ:</strong> ${fmtDate(row.date)}</p>
      <p><strong>المبلغ:</strong> ${money(row.amount || 0)}</p>
      <p><strong>المدفوع:</strong> ${money(row.paidAmount || 0)}</p>
      <p><strong>المتبقي:</strong> ${money(row.remainingAmount || 0)}</p>
    </div>
  `;
}

function buildCustomerReportPrintHtml(customer) {
  const rows = (customer.ledger || [])
    .map((l, idx) => {
      const tx = findTransactionByLedger(l);
      let txBlock = "";
      if (tx?.entry?.items?.length) {
        txBlock = `
          <tr><td colspan="7">
            <div style="margin:6px 0 10px;padding:8px;border:1px solid #ddd;border-radius:8px;">
              <strong>تفاصيل العملية:</strong>
              <table border="1" cellpadding="5" cellspacing="0" width="100%" style="margin-top:6px;">
                <tr><th>المنتجات</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>
                ${tx.entry.items
                  .map((i) => `<tr><td>${i.productName}</td><td>${i.qty}</td><td>${money(i.price)}</td><td>${money(i.qty * i.price)}</td></tr>`)
                  .join("")}
              </table>
              <p><strong>الإجمالي قبل الخصم:</strong> ${money(tx.entry.subtotal || 0)} |
              <strong>الخصم:</strong> ${
                tx.entry.discountType === "percent"
                  ? `${Number(tx.entry.discountValue || 0)}%`
                  : tx.entry.discountType === "fixed"
                  ? money(Number(tx.entry.discountValue || 0))
                  : "غير محدد"
              } |
              <strong>بعد الخصم:</strong> ${money(tx.entry.total || 0)} |
              <strong>المدفوع:</strong> ${money(tx.entry.paidAmount || 0)} |
              <strong>المتبقي:</strong> ${money(tx.entry.remainingAmount || 0)}</p>
            </div>
          </td></tr>`;
      }
      return `
        <tr>
          <td>${idx + 1}</td>
          <td>${l.type || "-"}</td>
          <td>${fmtDate(l.date)}</td>
          <td>${money(l.amount || 0)}</td>
          <td>${money(l.paidAmount || 0)}</td>
          <td>${money(l.remainingAmount || 0)}</td>
          <td>${tx ? "نعم" : "لا"}</td>
        </tr>
        ${txBlock}
      `;
    })
    .join("");

  return `
    <div style="padding:12px;">
      <h2>تقرير عميل شامل</h2>
      <p><strong>الاسم:</strong> ${customer.name}</p>
      <p><strong>الهاتف:</strong> ${customer.phone || "-"}</p>
      <p><strong>العنوان:</strong> ${customer.address || "-"}</p>
      <p><strong>الديون الحالية:</strong> ${money(customer.debt || 0)}</p>
      <hr/>
      <table border="1" cellpadding="6" cellspacing="0" width="100%">
        <tr>
          <th>#</th>
          <th>المصدر</th>
          <th>التاريخ</th>
          <th>المبلغ</th>
          <th>المدفوع</th>
          <th>المتبقي</th>
          <th>تفاصيل عملية</th>
        </tr>
        ${rows || `<tr><td colspan="7">لا توجد حركات لهذا العميل</td></tr>`}
      </table>
    </div>
  `;
}
window.kiroEditUser = (uid) => {
  if (getCurrentRole() !== "manager") return alert("هذه الصلاحية متاحة للمدير فقط");
  const u = app.state.users.find((x) => x.id === uid);
  if (!u) return;
  $("userId").value = u.id;
  $("userUsername").value = u.username;
  $("userPassword").value = u.password;
  $("userRole").value = u.role;
  showSection("users", "إدارة المستخدمين");
};
window.kiroDeleteUser = (uid) => {
  if (getCurrentRole() !== "manager") return alert("هذه الصلاحية متاحة للمدير فقط");
  const user = app.state.users.find((x) => x.id === uid);
  if (!user) return;
  if (user.role === "manager" && app.state.users.filter((u) => u.role === "manager").length <= 1) {
    return alert("لا يمكن حذف آخر مدير في النظام");
  }
  if (!confirm("تأكيد حذف المستخدم؟")) return;
  app.state.users = app.state.users.filter((x) => x.id !== uid);
  if (app.currentUser?.id === uid) {
    saveState();
    forceLogout();
    return;
  }
  saveState();
};
window.kiroEnterWarehouse = (warehouseId) => {
  app.inventoryViewWarehouseId = warehouseId;
  showSection("inventory", "إدارة المنتجات");
  renderAll();
};
window.kiroEditWarehouse = (warehouseId) => {
  const w = app.state.warehouses.find((x) => x.id === warehouseId);
  if (!w) return;
  $("warehouseId").value = w.id;
  $("warehouseName").value = w.name;
  showSection("warehouses", "إدارة المخازن");
};
window.kiroDeleteWarehouse = (warehouseId) => {
  const w = app.state.warehouses.find((x) => x.id === warehouseId);
  if (!w) return;
  if (app.state.warehouses.length <= 1) return alert("لا يمكن حذف آخر مخزن");
  const hasProducts = app.state.products.some((p) => p.warehouseId === warehouseId);
  if (hasProducts) return alert("لا يمكن حذف مخزن عليه منتجات");
  if (!confirm(`تأكيد حذف المخزن: ${w.name}؟`)) return;
  app.state.warehouses = app.state.warehouses.filter((x) => x.id !== warehouseId);
  if (app.inventoryViewWarehouseId === warehouseId) app.inventoryViewWarehouseId = null;
  saveState();
};


