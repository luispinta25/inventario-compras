"use strict";
(function () {
  const API = "/api/purchases/v2/orders";
  const labels = {
    BORRADOR: "Borrador",
    PREPARADO: "Preparado",
    ENVIANDO: "Enviando",
    ENVIO_INCIERTO: "Envío por verificar",
    ENVIADO: "Enviado al grupo",
    CONFIRMADO: "Confirmado",
    PARCIAL: "Recibido parcialmente",
    COMPLETADO: "Completado",
    CANCELADO: "Cancelado",
  };
  const catLabels = {
    agotados: "Agotado",
    riesgo: "En riesgo",
    bajo: "Bajo mínimo",
    agotado_inactivo: "Sin movimiento",
    normal: "Stock suficiente",
  };
  const state = {
    data: null,
    orders: [],
    providers: [],
    cart: new Map(),
    drafts: new Map(),
    filter: "agotados",
    sheetTab: "por_pedir",
    includeLegacy: true,
    onlyUrgentProviders: false,
    provider: null,
    current: null,
    busy: false,
    limit: 60,
    sheetLimit: 120,
    view: "providers",
    trail: [],
  };

  const el = (id) => document.getElementById(id);
  const money = (n) => window.app.formatCurrency(n);
  const num = (n) => Number(n) || 0;
  const api = async (path = "", options = {}) =>
    (await window.app.posApiRequest(API + path, options)).data;

  function node(tag, text, cls) {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }

  function button(text, fn, cls = "button button-secondary") {
    const b = node("button", text, cls);
    b.type = "button";
    b.addEventListener("click", () => run(fn));
    return b;
  }

  function plainButton(text, fn, cls = "button button-secondary") {
    const b = node("button", text, cls);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }

  async function run(fn) {
    if (state.busy) return;
    state.busy = true;
    const statusEl = el("ordersStatus");
    if (statusEl) statusEl.textContent = "Procesando…";
    try {
      await fn();
      if (statusEl) statusEl.textContent = "";
    } catch (e) {
      if (statusEl) statusEl.textContent = e.message;
      await window.app.askAlert(e.message);
    } finally {
      state.busy = false;
    }
  }

  function option(value, text) {
    const o = node("option", text);
    o.value = value;
    return o;
  }

  function input(type, value, min) {
    const e = node("input");
    e.type = type;
    e.value = value ?? "";
    if (min != null) e.min = min;
    return e;
  }

  function fmtSignedMoney(diff) {
    const sign = diff > 0 ? "+" : diff < 0 ? "-" : "";
    return `${sign}${money(Math.abs(diff))}`;
  }

  function fmtSignedPct(pct) {
    if (pct == null || !Number.isFinite(pct)) return "";
    const sign = pct > 0 ? "+" : "";
    return `${sign}${pct.toFixed(1)}%`;
  }

  function fmtDateShort(iso) {
    if (!iso) return "Sin fecha";
    const s = String(iso).slice(0, 10);
    return s;
  }

  function daysAgoText(iso) {
    if (!iso) return "Sin facturas recientes";
    const ms = Date.now() - Date.parse(iso);
    if (!Number.isFinite(ms)) return fmtDateShort(iso);
    const d = Math.max(0, Math.floor(ms / 86400000));
    if (d === 0) return "Última factura hoy";
    if (d === 1) return "Última factura ayer";
    return `Última factura hace ${d}d`;
  }

  function attachLightDismissFallback(dialog) {
    if ("closedBy" in HTMLDialogElement.prototype) return;
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    });
  }

  function lockBackdropScroll(dialog, scrollEl) {
    const canScroll = (el, dy) => {
      if (!el || el.scrollHeight <= el.clientHeight) return false;
      if (dy < 0) return el.scrollTop > 0;
      if (dy > 0) return el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      return false;
    };
    const onWheel = (event) => {
      const target = scrollEl && scrollEl.contains(event.target) ? scrollEl : null;
      if (!canScroll(target, event.deltaY)) event.preventDefault();
    };
    let lastTouchY = 0;
    const onTouchStart = (event) => {
      if (event.touches.length === 1) lastTouchY = event.touches[0].clientY;
    };
    const onTouchMove = (event) => {
      if (event.touches.length !== 1) return;
      const dy = lastTouchY - event.touches[0].clientY;
      lastTouchY = event.touches[0].clientY;
      const target = scrollEl && scrollEl.contains(event.target) ? scrollEl : null;
      if (!canScroll(target, dy)) event.preventDefault();
    };
    dialog.addEventListener("wheel", onWheel, { passive: false });
    dialog.addEventListener("touchstart", onTouchStart, { passive: true });
    dialog.addEventListener("touchmove", onTouchMove, { passive: false });
  }

  function openInfoDialog(titleText, buildBody) {
    const dialog = node("dialog", null, "order-compare-dialog");
    dialog.setAttribute("closedby", "any");
    const headingId = "orderDialogTitle_" + Math.random().toString(36).slice(2, 8);
    dialog.setAttribute("aria-labelledby", headingId);

    const header = node("div", null, "order-dialog-header");
    const h = node("h3", titleText);
    h.id = headingId;
    const closeBtn = plainButton("Cerrar", () => dialog.close(), "button button-secondary order-dialog-close");
    header.append(h, closeBtn);

    const body = node("div", null, "order-dialog-body");
    buildBody(body, () => dialog.close());

    dialog.append(header, body);
    attachLightDismissFallback(dialog);
    lockBackdropScroll(dialog, body);
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  function showView(view, remember = true) {
    if (remember && state.view !== view) state.trail.push(state.view);
    state.view = view;
    document.querySelectorAll("[data-order-view]").forEach((section) => {
      section.hidden = section.dataset.orderView !== view;
    });
    const nav = el("ordersNavigation");
    if (nav) nav.hidden = view === "providers";
    const provName =
      state.data?.proveedores_menu?.find((p) => p.id === state.provider)
        ?.empresa ||
      state.providers.find((p) => p.id === state.provider)?.empresa ||
      "Proveedor";
    const crumb = el("orderBreadcrumb");
    if (crumb) {
      crumb.textContent =
        {
          providers: "Proveedores",
          "provider-sheet": `Proveedores / ${provName}`,
          products: "Vista por productos",
          cart: "Revisión del pedido",
          history: "Seguimiento",
          detail: "Detalle del pedido",
          settings: "Parámetros de análisis",
        }[view] || "";
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function back() {
    showView(state.trail.pop() || "providers", false);
  }

  const supplierById = (id) =>
    state.data?.productos
      ?.flatMap((p) => p.proveedores)
      .find((r) => r.id === id);

  function setCartQuantity(product, relation, quantity) {
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      state.cart.delete(product.id);
    } else {
      state.cart.set(product.id, {
        product,
        relationId: relation.id,
        quantity: qty,
      });
    }
    updateStickyBar();
    renderCartBadge();
  }

  function renderCartBadge() {
    const navBtn = el("orderCartNav");
    if (navBtn) navBtn.textContent = `Revisar selección (${state.cart.size})`;
  }

  function getProviderMenuList() {
    if (state.data?.proveedores_menu?.length) {
      return state.data.proveedores_menu;
    }
    // Respaldo si el API aún no devuelve proveedores_menu
    return state.providers
      .map((p) => {
        const prods = (state.data?.productos || []).filter((i) =>
          i.proveedores.some((r) => r.proveedor_id === p.id),
        );
        const urg = prods.filter((i) =>
          ["agotados", "riesgo", "bajo"].includes(i.categoria),
        );
        return {
          id: p.id,
          empresa: p.empresa,
          vendedor: p.vendedor || null,
          ultima_factura: null,
          ciclo_dias: null,
          total_skus: prods.length,
          skus_confirmados: prods.length,
          skus_legacy: 0,
          urgentes_confirmados: urg.length,
          urgentes_legacy: 0,
          agotados_confirmados: urg.filter((i) => i.categoria === "agotados")
            .length,
          riesgo_confirmados: urg.filter((i) => i.categoria === "riesgo")
            .length,
          bajo_confirmados: urg.filter((i) => i.categoria === "bajo").length,
          anotaciones_pendientes: prods.filter((i) => i.anotaciones?.length)
            .length,
          inactivos: prods.filter((i) => i.categoria === "agotado_inactivo")
            .length,
        };
      })
      .filter((p) => p.total_skus > 0);
  }

  async function refresh() {
    const params = new URLSearchParams({
      dias: el("orderDays")?.value || "21",
      cobertura: el("orderCoverage")?.value || "21",
      seguridad: el("orderSafety")?.value || "7",
      plazo: el("orderLead")?.value || "3",
      auto_ciclo: el("orderAutoCycle")?.checked === false ? "0" : "1",
    });
    const [data, orders, providers] = await Promise.all([
      api("/catalog?" + params),
      api(),
      window.app
        .posApiRequest("/api/purchases/v2/providers")
        .then((r) => r.data),
    ]);
    state.data = data;
    state.orders = orders;
    state.providers = providers;
    renderAll();
  }

  function renderAll() {
    renderProviders();
    if (state.provider) renderProviderSheet();
    renderGlobalProductsHome();
    renderGlobalProducts();
    renderHistory();
    renderCart();
    renderCartBadge();
  }

  function renderProviders() {
    const box = el("ordersProviders");
    if (!box || !state.data) return;
    box.replaceChildren();
    const search = (el("orderProviderSearch")?.value || "")
      .trim()
      .toLocaleLowerCase();
    const list = getProviderMenuList().filter((p) => {
      if (
        search &&
        !`${p.empresa} ${p.vendedor || ""}`
          .toLocaleLowerCase()
          .includes(search)
      )
        return false;
      if (
        state.onlyUrgentProviders &&
        p.urgentes_confirmados + p.urgentes_legacy + p.anotaciones_pendientes ===
          0
      )
        return false;
      return true;
    });

    for (const p of list) {
      const card = plainButton(
        "",
        () => openProviderSheet(p.id),
        "orders-provider-card orders-provider-card-v2",
      );
      const monogram = node(
        "span",
        (p.empresa || "?").slice(0, 2).toUpperCase(),
        "orders-provider-monogram",
      );
      const content = node("span", null, "orders-provider-content");
      const titleRow = node("span", null, "orders-provider-title-row");
      titleRow.append(node("strong", p.empresa));
      if (p.ciclo_dias) {
        titleRow.append(
          node("span", `Ciclo ~${Math.round(p.ciclo_dias)}d`, "order-pill order-pill-muted"),
        );
      }

      const metaParts = [
        `${p.skus_confirmados} confirmados`,
        p.skus_legacy > 0 ? `${p.skus_legacy} ref. inventario` : null,
        daysAgoText(p.ultima_factura),
      ].filter(Boolean);
      const meta = node("span", metaParts.join(" · "), "orders-provider-meta");

      const badges = node("span", null, "orders-provider-badges");
      if (p.anotaciones_pendientes > 0) {
        badges.append(
          node(
            "span",
            `${p.anotaciones_pendientes} anotación${p.anotaciones_pendientes > 1 ? "es" : ""} POS`,
            "order-pill order-pill-info",
          ),
        );
      }
      if (p.agotados_confirmados > 0) {
        badges.append(
          node(
            "span",
            `${p.agotados_confirmados} agotado${p.agotados_confirmados > 1 ? "s" : ""}`,
            "order-pill order-pill-danger",
          ),
        );
      }
      const riesgoBajoConf = p.riesgo_confirmados + p.bajo_confirmados;
      if (riesgoBajoConf > 0) {
        badges.append(
          node(
            "span",
            `${riesgoBajoConf} riesgo / bajo`,
            "order-pill order-pill-warn",
          ),
        );
      }
      if (p.urgentes_legacy > 0) {
        badges.append(
          node(
            "span",
            `+${p.urgentes_legacy} ref. por revisar`,
            "order-pill order-pill-legacy",
          ),
        );
      }
      if (
        p.urgentes_confirmados === 0 &&
        p.urgentes_legacy === 0 &&
        p.anotaciones_pendientes === 0
      ) {
        badges.append(node("span", "Stock al día", "order-pill order-pill-ok"));
      }

      content.append(titleRow, meta, badges);
      card.append(monogram, content, node("span", "→", "orders-provider-arrow"));
      box.append(card);
    }

    if (!list.length) {
      box.append(
        node(
          "p",
          "No hay proveedores que coincidan con este filtro.",
          "orders-empty",
        ),
      );
    }
  }

  function openProviderSheet(providerId) {
    if (!state.data) return;
    state.provider = providerId;
    state.sheetTab = "por_pedir";
    state.sheetLimit = 120;
    if (el("orderSheetSearch")) el("orderSheetSearch").value = "";
    renderProviderSheet();
    showView("provider-sheet");
  }

  function getProviderRows(providerId) {
    const rows = [];
    for (const product of state.data?.productos || []) {
      const rel = product.proveedores.find((r) => r.proveedor_id === providerId);
      if (!rel) continue;
      rows.push({ product, rel });
    }
    return rows;
  }

  function isRowUrgent(product) {
    return (
      ["agotados", "riesgo", "bajo"].includes(product.categoria) ||
      product.anotaciones.length > 0
    );
  }

  function filterSheetRow(row, tab, includeLegacy, search) {
    const { product, rel } = row;
    if (!includeLegacy && !rel.confirmado) return false;
    if (tab === "por_pedir" && !isRowUrgent(product)) return false;
    if (tab === "agotados" && product.categoria !== "agotados") return false;
    if (
      tab === "riesgo_bajo" &&
      !["riesgo", "bajo"].includes(product.categoria)
    )
      return false;
    if (tab === "anotaciones" && !product.anotaciones.length) return false;
    if (tab === "inactivos" && product.categoria !== "agotado_inactivo")
      return false;
    if (search) {
      const hay =
        `${product.codigo} ${product.nombre} ${rel.codigo_principal_proveedor || ""}`.toLocaleLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  }

  function sortSheetRows(a, b) {
    // Prioridad 1: vínculos confirmados siempre arriba de los legacy
    const confDiff = Number(b.rel.confirmado) - Number(a.rel.confirmado);
    if (confDiff !== 0) return confDiff;
    // Prioridad 2: índice de urgencia
    const urgDiff = (b.product.urgencia_score || 0) - (a.product.urgencia_score || 0);
    if (urgDiff !== 0) return urgDiff;
    // Prioridad 3: alfabético
    return a.product.nombre.localeCompare(b.product.nombre, "es");
  }

  function openPriceCompareModal(product, currentRel) {
    openInfoDialog(`Comparación de precios · ${product.nombre}`, (body, close) => {
      body.append(
        node(
          "p",
          `Código ${product.codigo} · Comparación por costo neto en unidad interna (${product.unidad || "unidad"}).`,
          "order-dialog-subtitle",
        ),
      );

      const priced = product.proveedores
        .filter((r) => r.costo_base != null)
        .sort((a, b) => a.costo_base - b.costo_base);
      const bestBase = priced[0]?.costo_base ?? null;

      const wrap = node("div", null, "order-dialog-table-wrap");
      const table = node("table", null, "orders-table");
      const thead = node("thead");
      const hr = node("tr");
      [
        "Proveedor",
        "Vínculo",
        "Última compra",
        "Presentación",
        "Costo / base",
        "Diferencia vs actual",
        "Acción",
      ].forEach((h) => hr.append(node("th", h)));
      thead.append(hr);

      const tbody = node("tbody");
      product.proveedores.forEach((r) => {
        const tr = node(
          "tr",
          null,
          r.id === currentRel.id ? "is-current-provider-row" : "",
        );
        const nameTd = node("td");
        nameTd.append(node("strong", r.proveedor));
        if (r.id === currentRel.id) {
          nameTd.append(node("span", "Actual", "order-pill order-pill-info"));
        }
        if (bestBase != null && r.costo_base === bestBase) {
          nameTd.append(
            node("span", "Mejor precio", "order-pill order-pill-ok"),
          );
        }

        const originTd = node("td");
        originTd.append(
          node(
            "span",
            r.origen_etiqueta || (r.confirmado ? "Confirmado" : "Ref. inventario"),
            r.confirmado
              ? "order-pill order-pill-confirmed"
              : "order-pill order-pill-legacy",
          ),
        );

        const dateTd = node("td", fmtDateShort(r.ultima_compra));
        const presTd = node(
          "td",
          `${r.unidad_compra || product.unidad || "UNID"} × ${r.factor_conversion}`,
        );
        const costTd = node(
          "td",
          r.costo_base == null ? "Sin costo" : money(r.costo_base),
        );

        let diffText = "—";
        if (
          r.id !== currentRel.id &&
          r.costo_base != null &&
          currentRel.costo_base != null
        ) {
          const diff = r.costo_base - currentRel.costo_base;
          const pct =
            currentRel.costo_base > 0
              ? (diff / currentRel.costo_base) * 100
              : null;
          diffText =
            Math.abs(diff) < 0.0005
              ? "Mismo precio"
              : `${fmtSignedMoney(diff)} (${fmtSignedPct(pct)})`;
        } else if (r.id === currentRel.id) {
          diffText = "Referencia";
        }
        const diffTd = node("td", diffText);

        const actTd = node("td");
        if (r.id !== currentRel.id && Number(r.factor_conversion) > 0) {
          actTd.append(
            plainButton(
              "Pedir a este",
              () => {
                const qty =
                  r.cantidad_sugerida > 0
                    ? r.cantidad_sugerida
                    : state.cart.get(product.id)?.quantity || 1;
                setCartQuantity(product, r, qty);
                close();
                renderProviderSheet();
              },
              "button button-secondary order-btn-xs",
            ),
          );
        }

        tr.append(nameTd, originTd, dateTd, presTd, costTd, diffTd, actTd);
        tbody.append(tr);
      });

      table.append(thead, tbody);
      wrap.append(table);
      body.append(wrap);
    });
  }

  function buildPlainExplanation(product, rel) {
    const u = (product.unidad || "unidades").toLowerCase();
    const uCompra = (rel.unidad_compra || product.unidad || "unidades").toLowerCase();
    const totalDias = num(rel.cobertura_usada) + num(rel.plazo_usado);
    const sentences = [];

    // 1. Situación actual de stock
    if (product.stock <= 0) {
      sentences.push(`Actualmente este producto está agotado en tienda (0 ${u}).`);
    } else if (product.stock_minimo > 0 && product.stock < product.stock_minimo) {
      sentences.push(
        `Actualmente quedan ${product.stock} ${u} en tienda, por debajo del mínimo configurado (${product.stock_minimo} ${u}).`,
      );
    } else {
      sentences.push(`Actualmente hay ${product.stock} ${u} en tienda.`);
    }

    if (product.en_camino > 0) {
      sentences.push(
        `Además ya vienen ${product.en_camino} ${u} en camino de un pedido confirmado.`,
      );
    }

    if (product.anotaciones?.length) {
      const maxNote = product.anotaciones.reduce(
        (m, a) => Math.max(m, num(a.cantidad_sugerida)),
        0,
      );
      sentences.push(
        `Hay una anotación pendiente desde el punto de venta pidiendo ${maxNote} ${u}.`,
      );
    }

    // 2. Comportamiento de ventas en lenguaje natural
    if (product.ajuste_quiebre) {
      sentences.push(
        `En el último mes las ventas bajaron porque se quedó sin stock, pero en los últimos 90 días se vendieron ${product.vendido_90d} ${u} (y ${product.vendido_180d} ${u} en 6 meses).`,
      );
    } else if (product.vendido_30d > 0 || product.vendido_90d > 0) {
      sentences.push(
        `En los últimos 30 días se vendieron ${product.vendido_30d} ${u}, y en los últimos 90 días fueron ${product.vendido_90d} ${u}.`,
      );
    } else if (product.vendido_180d > 0) {
      sentences.push(
        `No tuvo ventas en los últimos 3 meses, pero en los últimos 6 meses se vendieron ${product.vendido_180d} ${u}.`,
      );
    } else if (product.stock_minimo > 0) {
      sentences.push(
        `No registra ventas recientes, pero tiene configurado un stock mínimo de ${product.stock_minimo} ${u}.`,
      );
    } else {
      sentences.push(`No registra ventas en los últimos 6 meses.`);
    }

    // 3. Cobertura y conclusión clara
    if (rel.cantidad_sugerida > 0) {
      const respaldo =
        rel.stock_seguridad > 0
          ? ` más un respaldo de ${rel.stock_seguridad} ${u} por si aumentan las ventas`
          : "";
      sentences.push(
        `Para cubrir los próximos ${totalDias} días (${rel.cobertura_usada} días hasta el siguiente pedido + ${rel.plazo_usado} días de entrega)${respaldo}, conviene tener ${rel.objetivo} ${u} en tienda.`,
      );
      const eq =
        num(rel.factor_conversion) > 1
          ? ` (equivalente a ${num(rel.cantidad_sugerida) * num(rel.factor_conversion)} ${u})`
          : "";
      sentences.push(
        `Por eso te sugerimos pedir ${rel.cantidad_sugerida} ${uCompra}${eq}.`,
      );
    } else {
      sentences.push(
        `Con lo que ya tienes en tienda${product.en_camino > 0 ? " y en camino" : ""} cubres los próximos ${totalDias} días, así que por ahora no es necesario pedir más.`,
      );
    }

    return sentences;
  }

  function openFormulaModal(product, rel) {
    openInfoDialog(`¿Por qué esta sugerencia? · ${product.nombre}`, (body) => {
      const uCompra = rel.unidad_compra || product.unidad || "unidades";
      const summaryBox = node("div", null, "order-why-summary");
      const headline =
        rel.cantidad_sugerida > 0
          ? `Te sugerimos pedir ${rel.cantidad_sugerida} ${uCompra}`
          : "Por ahora no hace falta pedir";
      summaryBox.append(node("h4", headline, "order-why-headline"));

      const sentences = buildPlainExplanation(product, rel);
      sentences.forEach((txt) => {
        summaryBox.append(node("p", txt, "order-why-text"));
      });
      body.append(summaryBox);

      // Detalle técnico colapsable para administración / revisión avanzada
      const details = node("details", null, "order-why-details");
      details.append(node("summary", "Ver detalle técnico del cálculo"));
      const list = node("dl", null, "order-formula-grid");
      const items = [
        ["Stock actual", `${product.stock} ${product.unidad || ""}`],
        ["Stock mínimo", `${product.stock_minimo} ${product.unidad || ""}`],
        ["En camino (confirmado)", `${product.en_camino} ${product.unidad || ""}`],
        [
          "Ventas netas",
          `30d: ${product.vendido_30d} · 90d: ${product.vendido_90d} · 180d: ${product.vendido_180d}`,
        ],
        [
          "Demanda diaria ponderada",
          `${product.promedio_diario}/día${product.ajuste_quiebre ? " (corregido por quiebre)" : ""}`,
        ],
        ["Clasificación ABC (180d)", `Clase ${product.abc}`],
        [
          "Cobertura + plazo aplicados",
          `${rel.cobertura_usada}d cobertura + ${rel.plazo_usado}d entrega`,
        ],
        ["Stock de seguridad", `${rel.stock_seguridad} ${product.unidad || ""}`],
        ["Punto de reorden (ROP)", `${rel.rop} ${product.unidad || ""}`],
        ["Nivel objetivo de stock", `${rel.objetivo} ${product.unidad || ""}`],
        ["Necesidad neta (base)", `${rel.necesidad_base} ${product.unidad || ""}`],
        [
          "Cantidad sugerida",
          `${rel.cantidad_sugerida} ${rel.unidad_compra || product.unidad || "unid."} (× ${rel.factor_conversion})`,
        ],
      ];
      items.forEach(([k, v]) => {
        const div = node("div");
        div.append(node("dt", k), node("dd", v));
        list.append(div);
      });
      details.append(list);
      body.append(details);
    });
  }

  function renderProviderSheet() {
    if (!state.data || !state.provider) return;
    const provInfo = getProviderMenuList().find((p) => p.id === state.provider);
    const allRows = getProviderRows(state.provider);

    el("orderSheetTitle").textContent = provInfo?.empresa || "Proveedor";
    const metaBits = [
      provInfo?.vendedor ? `Vendedor: ${provInfo.vendedor}` : null,
      daysAgoText(provInfo?.ultima_factura),
      provInfo?.ciclo_dias
        ? `Ciclo habitual: ~${Math.round(provInfo.ciclo_dias)} días`
        : null,
    ].filter(Boolean);
    el("orderSheetMeta").textContent = metaBits.join(" · ") || "HOJA DE PEDIDO";

    const confCount = allRows.filter((r) => r.rel.confirmado).length;
    const legCount = allRows.length - confCount;
    el("orderSheetSubtitle").textContent =
      `${confCount} productos confirmados por factura/XML · ${legCount} referencias de inventario. Los confirmados se muestran primero.`;

    // Tabs con contadores reales
    const tabsBox = el("orderSheetTabs");
    tabsBox.replaceChildren();
    const baseVisible = state.includeLegacy
      ? allRows
      : allRows.filter((r) => r.rel.confirmado);

    const tabs = [
      ["por_pedir", "Por pedir", baseVisible.filter((r) => isRowUrgent(r.product)).length],
      ["agotados", "Agotados activos", baseVisible.filter((r) => r.product.categoria === "agotados").length],
      [
        "riesgo_bajo",
        "En riesgo / Bajo",
        baseVisible.filter((r) => ["riesgo", "bajo"].includes(r.product.categoria)).length,
      ],
      ["anotaciones", "Anotaciones POS", baseVisible.filter((r) => r.product.anotaciones.length > 0).length],
      ["inactivos", "Sin movimiento", baseVisible.filter((r) => r.product.categoria === "agotado_inactivo").length],
      ["todos", "Todos", baseVisible.length],
    ];

    for (const [key, label, count] of tabs) {
      const btn = plainButton(
        `${label} (${count})`,
        () => {
          state.sheetTab = key;
          state.sheetLimit = 120;
          renderProviderSheet();
        },
        `orders-tab${state.sheetTab === key ? " is-active" : ""}`,
      );
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(state.sheetTab === key));
      tabsBox.append(btn);
    }

    const search = (el("orderSheetSearch")?.value || "")
      .trim()
      .toLocaleLowerCase();
    const filtered = allRows
      .filter((r) =>
        filterSheetRow(r, state.sheetTab, state.includeLegacy, search),
      )
      .sort(sortSheetRows);

    const container = el("orderSheetContainer");
    container.replaceChildren();

    if (!filtered.length) {
      container.append(
        node(
          "p",
          state.sheetTab === "por_pedir"
            ? "Este proveedor no tiene productos urgentes por pedir con los filtros actuales. Puedes revisar la pestaña «Todos» o «Sin movimiento»."
            : "No hay productos para esta vista o búsqueda.",
          "orders-empty",
        ),
      );
      updateStickyBar();
      return;
    }

    const table = node("table", null, "orders-sheet-table");
    const thead = node("thead");
    const hr = node("tr");
    [
      "Producto",
      "Estado",
      "Stock / Mín",
      "Ventas (30d / 90d)",
      "Precio y comparativa",
      "Sugerido",
      "Pedir",
    ].forEach((h) => hr.append(node("th", h)));
    thead.append(hr);

    const tbody = node("tbody");
    let legacyDividerInserted = false;
    const hasConfirmedInList = filtered.some((r) => r.rel.confirmado);

    for (const { product, rel } of filtered.slice(0, state.sheetLimit)) {
      if (hasConfirmedInList && !rel.confirmado && !legacyDividerInserted) {
        legacyDividerInserted = true;
        const divRow = node("tr", null, "orders-section-divider-row");
        const divCell = node(
          "td",
          "Referencias de inventario (sin factura reciente confirmada)",
        );
        divCell.colSpan = 7;
        divRow.append(divCell);
        tbody.append(divRow);
      }

      const inCart = state.cart.get(product.id);
      const isSelectedHere = inCart && inCart.relationId === rel.id;
      const isSelectedOther = inCart && inCart.relationId !== rel.id;

      const tr = node(
        "tr",
        null,
        [
          isSelectedHere ? "is-selected-row" : "",
          !rel.confirmado ? "is-legacy-row" : "",
        ]
          .filter(Boolean)
          .join(" "),
      );

      // 1. Row header: Producto
      const prodTh = node("th");
      prodTh.scope = "row";
      const prodTitle = node("div", null, "order-cell-title");
      prodTitle.append(node("strong", product.nombre));
      const prodMeta = node("div", null, "order-cell-meta");
      prodMeta.append(
        node("span", product.codigo, "order-code"),
        node(
          "span",
          rel.origen_etiqueta || (rel.confirmado ? "Confirmado" : "Ref. inventario"),
          rel.confirmado
            ? "order-pill order-pill-confirmed"
            : "order-pill order-pill-legacy",
        ),
        node("span", `ABC ${product.abc}`, `order-pill order-pill-abc-${product.abc.toLowerCase()}`),
      );
      if (product.anotaciones.length) {
        const maxNote = product.anotaciones.reduce(
          (m, a) => Math.max(m, num(a.cantidad_sugerida)),
          0,
        );
        prodMeta.append(
          node("span", `POS: pedir ${maxNote}`, "order-pill order-pill-info"),
        );
      }
      prodTh.append(prodTitle, prodMeta);
      if (rel.otro_proveedor_confirmado) {
        prodTh.append(
          node(
            "div",
            `⚠ Comprado rec. a ${rel.otro_proveedor_confirmado}`,
            "order-cell-warning",
          ),
        );
      }
      if (isSelectedOther) {
        const otherRel = supplierById(inCart.relationId);
        prodTh.append(
          node(
            "div",
            `En carrito con ${otherRel?.proveedor || "otro proveedor"} (${inCart.quantity})`,
            "order-cell-note",
          ),
        );
      }

      // 2. Estado
      const statusTd = node("td");
      statusTd.append(
        node(
          "span",
          catLabels[product.categoria] || product.categoria,
          "order-stock-badge " + product.categoria,
        ),
      );

      // 3. Stock / Min
      const stockTd = node("td");
      stockTd.append(
        node("strong", `${product.stock} ${product.unidad || ""}`),
        node(
          "div",
          `Mín: ${product.stock_minimo}${product.en_camino > 0 ? ` · En camino: ${product.en_camino}` : ""}`,
          "order-cell-sub",
        ),
      );

      // 4. Ventas
      const salesTd = node("td");
      salesTd.append(
        node("div", `${product.vendido_30d} / ${product.vendido_90d}`),
        node(
          "div",
          product.cobertura_dias == null
            ? product.vendido_180d > 0
              ? `180d: ${product.vendido_180d}`
              : "Sin ventas 180d"
            : `Cob: ${product.cobertura_dias}d (${product.promedio_diario}/d)`,
          "order-cell-sub",
        ),
      );

      // 5. Precio y comparativa multi-proveedor
      const priceTd = node("td");
      priceTd.append(
        node(
          "div",
          rel.costo_base == null ? "Sin costo" : money(rel.costo_base),
          "order-price-val",
        ),
      );
      if (rel.comparacion_precio) {
        const cmp = rel.comparacion_precio;
        let badgeText = "Mismo precio";
        let badgeCls = "order-cmp-btn is-equal";
        if (cmp.estado === "mas_economico") {
          badgeText = `Más económico (${fmtSignedPct(cmp.diff_pct)})`;
          badgeCls = "order-cmp-btn is-cheaper";
        } else if (cmp.estado === "mas_caro") {
          badgeText = `Más caro (${fmtSignedPct(cmp.diff_pct)})`;
          badgeCls = "order-cmp-btn is-pricier";
        }
        const cmpBtn = plainButton(
          badgeText,
          () => openPriceCompareModal(product, rel),
          badgeCls,
        );
        cmpBtn.title = `Ver comparación detallada (${cmp.total_comparados} proveedores)`;
        priceTd.append(cmpBtn);
      } else if (product.proveedores.length > 1) {
        priceTd.append(
          plainButton(
            `${product.proveedores.length} proveedores`,
            () => openPriceCompareModal(product, rel),
            "order-cmp-btn is-equal",
          ),
        );
      }

      // 6. Sugerido
      const sugTd = node("td");
      const sugVal = node(
        "strong",
        `${rel.cantidad_sugerida} ${rel.unidad_compra || ""}`,
      );
      const whyBtn = plainButton(
        "¿Por qué?",
        () => openFormulaModal(product, rel),
        "order-why-btn",
      );
      sugTd.append(sugVal, whyBtn);

      // 7. Pedir (checkbox + input inline)
      const orderTd = node("td", null, "order-qty-cell");
      const chk = node("input");
      chk.type = "checkbox";
      chk.checked = Boolean(isSelectedHere);
      chk.setAttribute("aria-label", `Incluir ${product.nombre} en el pedido`);

      const qtyInput = input(
        "number",
        isSelectedHere ? inCart.quantity : "",
        0,
      );
      qtyInput.step = "any";
      qtyInput.placeholder = String(rel.cantidad_sugerida || 0);
      qtyInput.className = "order-qty-input";
      qtyInput.setAttribute("aria-label", `Cantidad a pedir de ${product.nombre}`);

      chk.addEventListener("change", () => {
        if (chk.checked) {
          const val =
            num(qtyInput.value) > 0
              ? num(qtyInput.value)
              : rel.cantidad_sugerida > 0
                ? rel.cantidad_sugerida
                : 1;
          qtyInput.value = val;
          setCartQuantity(product, rel, val);
          tr.classList.add("is-selected-row");
        } else {
          qtyInput.value = "";
          setCartQuantity(product, rel, 0);
          tr.classList.remove("is-selected-row");
        }
      });

      qtyInput.addEventListener("input", () => {
        const val = num(qtyInput.value);
        if (val > 0) {
          chk.checked = true;
          setCartQuantity(product, rel, val);
          tr.classList.add("is-selected-row");
        } else {
          chk.checked = false;
          setCartQuantity(product, rel, 0);
          tr.classList.remove("is-selected-row");
        }
      });

      orderTd.append(chk, qtyInput);

      tr.append(prodTh, statusTd, stockTd, salesTd, priceTd, sugTd, orderTd);
      tbody.append(tr);
    }

    table.append(thead, tbody);
    container.append(table);

    if (filtered.length > state.sheetLimit) {
      container.append(
        plainButton(
          `Mostrar más (${filtered.length - state.sheetLimit} restantes)`,
          () => {
            state.sheetLimit += 120;
            renderProviderSheet();
          },
          "button button-secondary orders-load-more",
        ),
      );
    }

    updateStickyBar();
  }

  function updateStickyBar() {
    const bar = el("orderStickyBar");
    if (!bar || !state.provider) return;
    let count = 0;
    let total = 0;
    let missingCost = false;
    for (const item of state.cart.values()) {
      const r = supplierById(item.relationId);
      if (!r || r.proveedor_id !== state.provider) continue;
      count += 1;
      if (r.costo == null) missingCost = true;
      else total += item.quantity * r.costo;
    }
    bar.hidden = count === 0;
    if (count > 0) {
      el("orderStickyCount").textContent =
        `${count} producto${count > 1 ? "s" : ""} seleccionado${count > 1 ? "s" : ""} para este proveedor`;
      el("orderStickyTotal").textContent =
        `Estimado neto ${money(total)}${missingCost ? " (hay ítems sin costo)" : ""}`;
    }
  }

  // Vista secundaria global por productos
  function renderGlobalProductsHome() {
    const home = el("ordersHome");
    if (!home || !state.data) return;
    home.replaceChildren();
    for (const [key, title] of [
      ["agotados", "Agotados activos"],
      ["riesgo", "En riesgo"],
      ["bajo", "Bajo mínimo"],
      ["agotado_inactivo", "Sin movimiento"],
      ["sin_vinculo", "Sin proveedor"],
    ]) {
      const b = plainButton("", () => {
        state.filter = key;
        state.limit = 60;
        renderGlobalProducts();
      });
      b.className = "order-count";
      b.dataset.filter = key;
      const count = state.data.contadores?.[key] ?? 0;
      b.append(node("strong", count), node("span", title));
      home.append(b);
    }
    home.append(
      plainButton("Ver todos", () => {
        state.filter = "todos";
        state.limit = 60;
        renderGlobalProducts();
      }),
    );
  }

  function renderGlobalProducts() {
    const box = el("ordersProducts");
    if (!box || !state.data) return;
    box.replaceChildren();
    const search = (el("orderSearch")?.value || "").trim().toLocaleLowerCase();
    document.querySelectorAll(".order-count").forEach((b) => {
      b.classList.toggle("is-selected", b.dataset.filter === state.filter);
      b.setAttribute("aria-pressed", String(b.dataset.filter === state.filter));
    });
    const rows = state.data.productos
      .filter(
        (p) =>
          (state.filter === "todos" ||
            (state.filter === "sin_vinculo"
              ? !p.proveedores.length
              : p.categoria === state.filter)) &&
          (!search ||
            `${p.codigo} ${p.nombre}`.toLocaleLowerCase().includes(search)),
      )
      .sort((a, b) => (b.urgencia_score || 0) - (a.urgencia_score || 0));

    for (const p of rows.slice(0, state.limit)) {
      const card = node("article", null, "order-product");
      const heading = node("div", null, "order-product-heading");
      heading.append(
        node("h4", `${p.codigo} · ${p.nombre}`),
        node(
          "span",
          catLabels[p.categoria] || p.categoria,
          "order-stock-badge " + p.categoria,
        ),
      );
      card.append(
        heading,
        node(
          "p",
          `Stock ${p.stock} ${p.unidad || ""} · mínimo ${p.stock_minimo} · ventas 30d: ${p.vendido_30d} / 90d: ${p.vendido_90d} · clase ${p.abc} · en camino ${p.en_camino}`,
        ),
      );
      if (!p.proveedores.length) {
        card.append(
          node(
            "p",
            "Vincula el producto a un proveedor antes de pedirlo.",
            "order-warning",
          ),
        );
        box.append(card);
        continue;
      }
      const select = node("select");
      select.setAttribute("aria-label", `Proveedor de ${p.nombre}`);
      p.proveedores.forEach((r) =>
        select.append(
          option(
            r.id,
            `${r.proveedor} (${r.origen_etiqueta || (r.confirmado ? "Confirmado" : "Ref.")}) · ${r.costo_base == null ? "sin costo" : money(r.costo_base) + "/" + (p.unidad || "u")}`,
          ),
        ),
      );
      select.value =
        state.cart.get(p.id)?.relationId || p.proveedores[0]?.id || "";
      const initRel = p.proveedores.find((r) => r.id === select.value);
      const qty = input(
        "number",
        state.cart.get(p.id)?.quantity ?? initRel?.cantidad_sugerida ?? 0,
        0,
      );
      qty.step = "any";
      select.addEventListener("change", () => {
        const r = p.proveedores.find((x) => x.id === select.value);
        if (r && !state.cart.has(p.id)) qty.value = r.cantidad_sugerida;
      });
      card.append(
        select,
        qty,
        button(
          "Añadir al pedido",
          () => {
            const r = p.proveedores.find((x) => x.id === select.value);
            const value = Number(qty.value);
            if (!r || !(Number(r.factor_conversion) > 0) || value <= 0) {
              throw Error("Selecciona proveedor, conversión válida y cantidad.");
            }
            setCartQuantity(p, r, value);
            renderCart();
          },
          "button button-primary",
        ),
      );
      box.append(card);
    }

    if (rows.length > state.limit) {
      box.append(
        plainButton(`Mostrar más (${rows.length - state.limit} restantes)`, () => {
          state.limit += 60;
          renderGlobalProducts();
        }),
      );
    }
    if (!rows.length) {
      box.append(node("p", "No hay productos para este filtro.", "orders-empty"));
    }
  }

  function renderHistory() {
    const table = el("ordersHistory");
    if (!table) return;
    table.replaceChildren();
    state.orders.forEach((o) => {
      const row = node("div", null, "order-history-row");
      row.append(
        node(
          "span",
          `P-${o.numero} · ${o.proveedor?.empresa || ""} · ${labels[o.estado] || o.estado} · ${o.fecha_esperada || "Sin fecha prevista"}`,
        ),
        button("Abrir", () => openOrder(o.id)),
      );
      table.append(row);
    });
    if (!state.orders.length) {
      table.append(node("p", "Todavía no hay pedidos guardados."));
    }
  }

  function renderCart() {
    const box = el("ordersCart");
    if (!box) return;
    box.replaceChildren();
    renderCartBadge();
    const groups = new Map();
    for (const item of state.cart.values()) {
      const r = supplierById(item.relationId);
      if (!r) continue;
      if (!groups.has(r.proveedor_id)) groups.set(r.proveedor_id, []);
      groups.get(r.proveedor_id).push({ ...item, r });
    }
    for (const [providerId, items] of groups) {
      const card = node("article", null, "order-product");
      card.append(node("h3", `Pedido a ${items[0].r.proveedor}`));
      let total = 0;
      let unknown = false;
      for (const i of items) {
        if (i.r.costo == null) unknown = true;
        else total += i.quantity * i.r.costo;
        const row = node("div", null, "order-history-row");
        row.append(
          node(
            "span",
            `${i.r.codigo_principal_proveedor || i.product.codigo} · ${i.product.nombre} · ${i.quantity} ${i.r.unidad_compra || ""} = ${i.quantity * num(i.r.factor_conversion)} ${i.product.unidad || ""}`,
          ),
          plainButton("Quitar", () => {
            state.cart.delete(i.product.id);
            renderCart();
            if (state.provider) renderProviderSheet();
          }),
        );
        card.append(row);
      }
      card.append(
        node(
          "p",
          `Estimado neto ${money(total)}${unknown ? " · hay líneas sin costo" : ""}. Impuestos y transporte sujetos a revisión.`,
        ),
      );
      const notes = node("textarea");
      notes.placeholder = "Notas del pedido";
      notes.setAttribute("aria-label", "Notas del pedido");
      const expected = input("date", "");
      expected.setAttribute("aria-label", "Fecha esperada");

      async function saveOrder(prepareImmediately) {
        let draft = state.drafts.get(providerId);
        if (!draft) {
          draft = { idempotency_key: crypto.randomUUID() };
          state.drafts.set(providerId, draft);
        }
        const lines = items.map((i) => ({
          relacion_id: i.relationId,
          cantidad: i.quantity,
          anotacion_id:
            i.product.anotaciones.find(
              (a) =>
                a.proveedor_principal_id === providerId ||
                a.proveedor_alternativo_id === providerId,
            )?.id || null,
        }));
        let order = await api("", {
          method: "POST",
          body: JSON.stringify({
            ...draft,
            proveedor_id: providerId,
            lineas: lines,
            notas: notes.value,
            fecha_esperada: expected.value,
          }),
        });
        if (prepareImmediately && order.estado === "BORRADOR") {
          order = await action(order, "PREPARAR");
        }
        state.drafts.delete(providerId);
        items.forEach((i) => state.cart.delete(i.product.id));
        await refresh();
        await openOrder(order.id);
      }

      const actionsRow = node("div", null, "orders-actions");
      actionsRow.append(
        button("Guardar borrador", () => saveOrder(false), "button button-secondary"),
        button("Guardar y preparar", () => saveOrder(true), "button button-primary"),
      );
      card.append(notes, node("label", "Entrega esperada"), expected, actionsRow);
      box.append(card);
    }
    if (!groups.size) {
      box.append(
        node(
          "p",
          "Selecciona productos desde un proveedor para preparar tu pedido.",
        ),
      );
    }
  }

  async function action(order, accion, motivo = "") {
    return api("/" + order.id + "/action", {
      method: "POST",
      body: JSON.stringify({ version: order.version, accion, motivo }),
    });
  }

  function pdf(order) {
    const doc = new window.jspdf.jsPDF();
    doc.setFontSize(18);
    doc.text(`Ferrisoluciones · Pedido P-${order.numero}`, 14, 20);
    doc.setFontSize(11);
    doc.text(order.proveedor, 14, 30);
    doc.text(
      `Entrega prevista: ${order.fecha_esperada || "por confirmar"}`,
      14,
      38,
    );
    doc.autoTable({
      startY: 45,
      head: [
        [
          "Código proveedor",
          "Producto / presentación",
          "Cantidad",
          "Costo neto",
        ],
      ],
      body: order.lineas.map((l) => [
        l.codigo_proveedor || l.codigo,
        `${l.descripcion_proveedor || l.nombre}\n${l.unidad_compra || ""} × ${l.factor_conversion}`,
        l.cantidad,
        l.costo == null ? "Por confirmar" : money(l.costo),
      ]),
      styles: { fontSize: 9 },
    });
    let y = doc.lastAutoTable.finalY + 10;
    if (y > 255) {
      doc.addPage();
      y = 20;
    }
    doc.text(
      doc.splitTextToSize(
        `Notas: ${order.notas || "Sin notas"}\nValores estimados; impuestos, transporte y disponibilidad por confirmar.`,
        180,
      ),
      14,
      y,
    );
    return doc;
  }

  async function send(order) {
    if (
      !(await window.app.askConfirm(
        `Enviar P-${order.numero} al grupo interno de compras?`,
        { confirmText: "Enviar al grupo" },
      ))
    )
      return;
    const sending = await action(order, "ENVIAR");
    try {
      const media = pdf(sending).output("datauristring").split(",")[1];
      const response = await window.app.posApiRequest(
        "/api/whatsapp/send-media",
        {
          method: "POST",
          body: JSON.stringify({
            media: {
              media,
              mediatype: "document",
              mimetype: "application/pdf",
              fileName: `Pedido_P-${order.numero}.pdf`,
              caption: `Pedido P-${order.numero} · ${order.proveedor}\n${order.lineas.length} líneas · Entrega ${order.fecha_esperada || "por confirmar"}`,
            },
          }),
        },
      );
      if (
        response?.success === false ||
        response?.ok === false ||
        response?.data?.success === false
      )
        throw Error("No se confirmó el envío al grupo.");
      await action(sending, "ENVIADO");
    } catch (e) {
      try {
        await action(sending, "ENVIO_INCIERTO", e.message);
      } catch (_) {}
      throw Error(
        "El envío requiere verificación. Revisa el grupo antes de marcarlo como enviado; el sistema no lo reenviará automáticamente.",
      );
    }
    await refresh();
    await openOrder(order.id);
  }

  async function openOrder(id) {
    state.current = await api("/" + id);
    renderDetail();
    showView("detail");
  }

  function renderDetail() {
    const o = state.current;
    const box = el("ordersDetail");
    box.replaceChildren();
    if (!o) return;
    box.append(
      node("h3", `P-${o.numero} · ${o.proveedor} · ${labels[o.estado]}`),
      node(
        "p",
        `${o.notas || "Sin notas"} · Entrega ${o.fecha_esperada || "por confirmar"}`,
      ),
    );
    const t = node("table", null, "orders-table");
    const head = node("tr");
    [
      "Producto",
      "Pedido (base)",
      "Recibido",
      "Pendiente",
      "Costo pedido",
    ].forEach((v) => head.append(node("th", v)));
    const th = node("thead");
    th.append(head);
    const tb = node("tbody");
    o.lineas.forEach((l) => {
      const tr = node("tr");
      [
        `${l.codigo_proveedor || l.codigo} · ${l.nombre}`,
        `${num(l.cantidad) * num(l.factor_conversion)} ${l.unidad_interna || ""}`,
        l.recibido_base,
        l.pendiente_base,
        l.costo == null ? "Sin costo" : money(l.costo),
      ].forEach((v) => tr.append(node("td", v)));
      tb.append(tr);
    });
    t.append(th, tb);
    box.append(t);

    const actions = node("div", null, "orders-actions");
    actions.append(
      button("Descargar PDF", () => pdf(o).save(`Pedido_P-${o.numero}.pdf`)),
    );
    if (o.estado === "BORRADOR") {
      actions.append(
        button("Editar borrador", () => {
          if (
            o.lineas.some(
              (l) =>
                !state.data.productos.some(
                  (p) =>
                    p.id === l.producto_id &&
                    p.proveedores.some((r) => r.id === l.relacion_id),
                ),
            )
          )
            throw Error(
              "Hay vínculos retirados. Revisa el catálogo antes de editar este borrador.",
            );
          state.cart.clear();
          state.drafts.set(o.proveedor_id, {
            id: o.id,
            version: o.version,
            idempotency_key: o.idempotency_key,
          });
          o.lineas.forEach((l) => {
            const p = state.data.productos.find((p) => p.id === l.producto_id);
            if (p && p.proveedores.some((r) => r.id === l.relacion_id))
              state.cart.set(p.id, {
                product: p,
                relationId: l.relacion_id,
                quantity: num(l.cantidad),
              });
          });
          renderCart();
          showView("cart");
          const notes = el("ordersCart").querySelector("textarea");
          const date = el("ordersCart").querySelector("input[type=date]");
          if (notes) notes.value = o.notas;
          if (date) date.value = o.fecha_esperada || "";
        }),
        button("Preparar pedido", async () => {
          if (
            o.lineas.some((l) => l.costo == null) &&
            !(await window.app.askConfirm(
              "Hay costos sin confirmar. Preparar igualmente?",
              { confirmText: "Preparar" },
            ))
          )
            return;
          state.current = await action(o, "PREPARAR");
          renderDetail();
          await refresh();
        }),
      );
    }
    if (o.estado === "PREPARADO")
      actions.append(
        button(
          "Enviar al grupo interno",
          () => send(o),
          "button button-primary",
        ),
      );
    if (["ENVIANDO", "ENVIO_INCIERTO"].includes(o.estado)) {
      actions.append(
        button("Verifiqué que llegó al grupo", async () => {
          if (
            await window.app.askConfirm(
              "Confirma que verificaste el PDF en el grupo interno.",
              { confirmText: "Marcar enviado" },
            )
          ) {
            state.current = await action(o, "ENVIADO");
            renderDetail();
            await refresh();
          }
        }),
        button("Verifiqué que no llegó; permitir reintento", async () => {
          if (
            await window.app.askConfirm(
              "Comprueba el grupo y espera a que termine el intento anterior. ¿Confirmas que el PDF no llegó?",
              { confirmText: "No llegó; habilitar envío" },
            )
          ) {
            state.current = await action(
              o,
              "REINTENTAR",
              "Verificación manual: el PDF no llegó al grupo",
            );
            renderDetail();
            await refresh();
          }
        }),
      );
    }
    if (o.estado === "ENVIADO")
      actions.append(
        button("Confirmado por proveedor", async () => {
          state.current = await action(o, "CONFIRMAR");
          renderDetail();
          await refresh();
        }),
      );
    const reason = node("textarea");
    reason.placeholder = "Motivo de cierre o cancelación";
    reason.setAttribute("aria-label", "Motivo de cierre o cancelación");
    if (["ENVIADO", "CONFIRMADO", "PARCIAL"].includes(o.estado))
      actions.append(
        button("Cerrar saldo pendiente", async () => {
          if (reason.value.trim().length < 3) throw Error("Indica el motivo.");
          if (
            await window.app.askConfirm(
              "Cerrar el pedido conservando sus faltantes e historial?",
              { confirmText: "Cerrar pedido" },
            )
          ) {
            state.current = await action(o, "CERRAR", reason.value);
            renderDetail();
            await refresh();
          }
        }),
      );
    if (
      ["BORRADOR", "PREPARADO", "ENVIADO", "CONFIRMADO"].includes(o.estado) &&
      !o.facturas.length
    )
      actions.append(
        button("Cancelar pedido", async () => {
          if (reason.value.trim().length < 3) throw Error("Indica el motivo.");
          if (
            await window.app.askConfirm("Cancelar el pedido?", {
              confirmText: "Cancelar pedido",
            })
          ) {
            state.current = await action(o, "CANCELAR", reason.value);
            renderDetail();
            await refresh();
          }
        }),
      );
    box.append(actions, reason, node("h4", "Facturas y entregas"));
    o.facturas.forEach((f) => {
      const row = node("div", null, "order-history-row");
      row.append(
        node(
          "span",
          `${f.numero_factura} · ${f.fecha_emision} · ${money(f.total)}`,
        ),
        button("Ver factura", () => window.openInvoiceFromOrder(f.id)),
      );
      box.append(row);
    });
    if (!o.facturas.length)
      box.append(
        node(
          "p",
          "Sin facturas asociadas. Al registrar una factura podrás seleccionar este pedido.",
        ),
      );
    o.recepciones.forEach((r) => {
      const l = o.lineas.find((l) => l.id === r.linea_id);
      box.append(
        node(
          "p",
          `${r.nombre || r.codigo_proveedor || "Producto"} · recibido ${r.cantidad_recibida} × ${r.factor_conversion}${l && l.costo != null ? " · variación costo/base " + money(num(r.costo_neto) / num(r.factor_conversion) - num(l.costo) / num(l.factor_conversion)) : ""}${!l ? " · adicional al pedido" : ""}`,
        ),
      );
    });
    box.append(node("h4", "Historial"));
    o.eventos.forEach((e) =>
      box.append(
        node(
          "p",
          `${new Date(e.created_at).toLocaleString("es-EC")} · ${e.accion} · ${e.usuario}${e.detalle ? " · " + e.detalle : ""}`,
        ),
      ),
    );
  }

  window.initPedidos = async () => {
    if (!el("ordersProviders")) return;
    if (!el("orderRefresh").dataset.bound) {
      el("orderRefresh").dataset.bound = "1";
      el("orderRefresh").addEventListener("click", () =>
        run(async () => {
          await refresh();
          back();
        }),
      );
      el("orderProductsNav")?.addEventListener("click", () => {
        state.filter = "agotados";
        renderGlobalProducts();
        showView("products");
      });
      el("orderCartNav")?.addEventListener("click", () => {
        renderCart();
        showView("cart");
      });
      el("orderHistoryNav")?.addEventListener("click", () => {
        renderHistory();
        showView("history");
      });
      el("orderSettingsNav")?.addEventListener("click", () =>
        showView("settings"),
      );
      el("orderBack")?.addEventListener("click", back);
      el("orderHomeNav")?.addEventListener("click", () => {
        state.trail = [];
        showView("providers", false);
      });
      el("orderProviderSearch")?.addEventListener("input", () => {
        if (state.data) renderProviders();
      });
      el("orderOnlyUrgentProviders")?.addEventListener("change", (e) => {
        state.onlyUrgentProviders = e.target.checked;
        if (state.data) renderProviders();
      });
      el("orderSheetSearch")?.addEventListener("input", () => {
        if (state.data) renderProviderSheet();
      });
      el("orderIncludeLegacy")?.addEventListener("change", (e) => {
        state.includeLegacy = e.target.checked;
        if (state.data) renderProviderSheet();
      });
      el("orderSelectUrgentBtn")?.addEventListener("click", () => {
        if (!state.data || !state.provider) return;
        const search = (el("orderSheetSearch")?.value || "")
          .trim()
          .toLocaleLowerCase();
        const rows = getProviderRows(state.provider)
          .filter((r) =>
            filterSheetRow(r, state.sheetTab, state.includeLegacy, search),
          )
          .filter(
            ({ product, rel }) =>
              isRowUrgent(product) && !rel.otro_proveedor_confirmado,
          );
        for (const { product, rel } of rows) {
          const qty = rel.cantidad_sugerida > 0 ? rel.cantidad_sugerida : 1;
          setCartQuantity(product, rel, qty);
        }
        renderProviderSheet();
      });
      el("orderClearProviderBtn")?.addEventListener("click", () => {
        if (!state.provider) return;
        for (const [prodId, item] of [...state.cart.entries()]) {
          const r = supplierById(item.relationId);
          if (r && r.proveedor_id === state.provider) {
            state.cart.delete(prodId);
          }
        }
        renderProviderSheet();
        renderCartBadge();
      });
      el("orderStickyReviewBtn")?.addEventListener("click", () => {
        renderCart();
        showView("cart");
      });
      el("orderSearch")?.addEventListener("input", () => {
        if (state.data) renderGlobalProducts();
      });
    }
    state.trail = [];
    showView("providers", false);
    await run(refresh);
  };

  // Asociación de factura con pedido existente (intacta para recepción de facturas)
  window.selectInvoicePurchaseOrder = async (payload) => {
    const orders = await api(
      "?" +
        new URLSearchParams({
          proveedor_id: payload.proveedor_id,
          abiertos: "1",
        }),
    );
    return new Promise((resolve) => {
      const dialog = node("dialog", null, "order-invoice-dialog");
      const form = node("div");
      const title = node("h2", "¿A qué pedido pertenece esta factura?");
      const select = node("select");
      select.setAttribute("aria-label", "Pedido de la factura");
      select.append(
        option("", "Selecciona una opción"),
        option("directa", "Compra sin pedido previo"),
      );
      orders.forEach((o) =>
        select.append(
          option(
            o.id,
            `P-${o.numero} · ${labels[o.estado]} · ${o.fecha_esperada || "sin fecha"}`,
          ),
        ),
      );
      function modalButton(text, fn, cls = "button button-secondary") {
        const b = node("button", text, cls);
        b.type = "button";
        b.addEventListener("click", async () => {
          try {
            await fn();
          } catch (e) {
            status.textContent = e.message;
          }
        });
        return b;
      }
      const content = node("div");
      const status = node("p");
      const cancel = modalButton("Cancelar", () => finish(null));
      const confirm = modalButton(
        "Confirmar asociación",
        () => {
          if (!select.value)
            throw Error("Selecciona un pedido o compra sin pedido previo.");
          if (select.value !== "directa" && !detail)
            throw Error("Espera a que cargue el pedido.");
          const mapping = controls.map((c, index) => ({
            index,
            linea_id: c.select.value || null,
            factor: Number(c.factor.value),
          }));
          if (
            mapping.some(
              (m) =>
                m.linea_id && (!Number.isFinite(m.factor) || m.factor <= 0),
            )
          )
            throw Error("Revisa las conversiones de las líneas.");
          finish({
            pedido_id: select.value === "directa" ? null : select.value,
            mapping,
          });
        },
        "button button-primary",
      );
      let detail = null;
      let controls = [];
      let token = 0;
      function finish(value) {
        dialog.close();
        dialog.remove();
        resolve(value);
      }
      dialog.addEventListener("cancel", (e) => {
        e.preventDefault();
        finish(null);
      });
      select.addEventListener("change", async () => {
        const current = ++token;
        detail = null;
        controls = [];
        content.replaceChildren();
        status.textContent = "";
        confirm.disabled = true;
        if (!select.value || select.value === "directa") {
          confirm.disabled = !select.value;
          return;
        }
        try {
          const d = await api("/" + select.value);
          if (current !== token) return;
          detail = d;
          content.append(
            node(
              "p",
              "Revisa cada correspondencia y conversión. Las cantidades recibidas se acumulan en unidades internas del pedido. Los adicionales no reducen sus faltantes.",
            ),
          );
          payload.items.forEach((item, index) => {
            const row = node("div", null, "order-match-row");
            const match = node("select");
            match.setAttribute(
              "aria-label",
              `Línea de pedido para ${item.nombre_proveedor}`,
            );
            match.append(
              option("", "Producto adicional / sin correspondencia"),
            );
            d.lineas.forEach((l) =>
              match.append(
                option(
                  l.id,
                  `${l.codigo} · ${l.nombre} · pendiente ${l.pendiente_base} ${l.unidad_interna || ""}`,
                ),
              ),
            );
            const candidates = d.lineas.filter(
              (l) =>
                (item.inventory_id && l.producto_id === item.inventory_id) ||
                (item.codigo && l.codigo === item.codigo) ||
                (item.recepcion === "NO_RECIBIDO" &&
                  item.codigo_proveedor &&
                  l.codigo_proveedor === item.codigo_proveedor),
            );
            const exact = candidates.length === 1 ? candidates[0] : null;
            if (exact) match.value = exact.id;
            const received =
              item.recepcion === "NO_RECIBIDO"
                ? 0
                : item.recepcion === "PARCIAL"
                  ? num(item.cantidad_recibida)
                  : num(item.cantidad);
            const factor = input("number", 1, 0.000001);
            factor.step = "any";
            factor.setAttribute(
              "aria-label",
              `Unidades internas por unidad facturada, línea ${index + 1}`,
            );
            const summary = node("p");
            function sync() {
              const l = d.lineas.find((l) => l.id === match.value);
              if (l) {
                factor.value =
                  item.presentacion && received > 0
                    ? num(item.presentacion.cantidad_inventario) / received
                    : item.codigo_proveedor &&
                        item.codigo_proveedor === l.codigo_proveedor
                      ? l.factor_conversion
                      : 1;
              }
              factor.disabled = !l;
              update();
            }
            function update() {
              const l = d.lineas.find((l) => l.id === match.value);
              summary.textContent = l
                ? `Recibido: ${received} × ${factor.value} = ${(received * num(factor.value)).toFixed(3)} ${l.unidad_interna || ""}. Pedido original: ${l.cantidad} × ${l.factor_conversion}. Costo facturado/base ${money(num(item.costo_neto) / Math.max(num(factor.value), 0.000001))}; pedido/base ${l.costo == null ? "sin costo" : money(num(l.costo) / num(l.factor_conversion))}.`
                : "Se registrará como producto adicional.";
            }
            match.addEventListener("change", sync);
            factor.addEventListener("input", update);
            sync();
            controls.push({ select: match, factor });
            row.append(
              node(
                "h4",
                `${index + 1}. ${item.nombre_proveedor || item.codigo || "Producto"} · facturado ${item.cantidad}`,
              ),
              match,
              node(
                "label",
                "Unidades internas del pedido por unidad facturada",
              ),
              factor,
              summary,
            );
            content.append(row);
          });
          confirm.disabled = false;
        } catch (e) {
          status.textContent = e.message;
        }
      });
      form.append(title, select, status, content, cancel, confirm);
      dialog.append(form);
      document.body.append(dialog);
      dialog.showModal();
      if (payload.pedido_seleccionado) {
        select.value = payload.pedido_id || "directa";
        if (select.value) select.dispatchEvent(new Event("change"));
        else
          status.textContent =
            "El pedido seleccionado ya no está abierto. Revisa la asociación.";
      }
    });
  };
})();
