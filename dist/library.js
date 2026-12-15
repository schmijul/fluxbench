import { catalog } from "./data.js";
import { thumbnail } from "./scene.js";

const GROUPS = ["Controllers", "RF Modules", "Sensors", "Components"];

const FALLBACK_DESCRIPTORS = {
  arduino: "ATmega328P · 5 V",
  esp32: "Wi-Fi & Bluetooth · 3,3 V",
  usrp: "Software-Defined Radio",
  amp: "20 dB · switchable",
  rffilter: "Bandpass · passive",
  splitter: "1-to-2 · passive",
  antenna: "2 dBi · RF",
  led: "Indicator · 10 mA",
  button: "Digital input",
  resistor: "Passive · resistor",
  capacitor: "Passive · capacitor",
  switch: "Digital switch",
  breadboard: "Solderless breadboard",
  rf: "Radio-frequency module",
};

function catalogItems(source) {
  if (Array.isArray(source)) return source;
  if (!source || typeof source !== "object") return [];

  return Object.entries(source).flatMap(([key, value]) => {
    if (Array.isArray(value)) {
      return value.map((item) => ({ category: key, ...item }));
    }
    if (value && typeof value === "object") {
      return [{ type: key, ...value }];
    }
    return [];
  });
}

function groupFor(item) {
  const value = String(item.category || item.group || "").toLowerCase();
  if (value.includes("sensor")) return "Sensors";
  if (value.includes("controller") || value.includes("board")) return "Controllers";
  if (value.includes("rf") || value.includes("radio")) return "RF Modules";
  return "Components";
}

function descriptorFor(item) {
  if (item.descriptor) return String(item.descriptor);
  const identity = `${item.type || ""} ${item.name || ""}`.toLowerCase();
  const match = Object.keys(FALLBACK_DESCRIPTORS).find((key) => identity.includes(key));
  if (match) return FALLBACK_DESCRIPTORS[match];

  const supplied = item.subtitle || item.description;
  return supplied ? String(supplied) : "Electronic component";
}

function normalizedCatalog() {
  return catalogItems(catalog)
    .map((item, index) => {
      const type = String(item.type || item.id || item.kind || `part-${index}`);
      return {
        ...item,
        type,
        name: String(item.name || item.label || item.title || type),
        category: groupFor(item),
        descriptor: descriptorFor(item),
      };
    })
    .filter((item) => item.type && item.name);
}

function libraryIcon() {
  const icon = document.createElement("span");
  icon.className = "part-library__icon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none">
      <path d="M5.2 6.3h13.6v12.1H5.2z"/>
      <path d="M8.1 3.8v3M12 3.8v3M15.9 3.8v3M8.1 18.2v2M12 18.2v2M15.9 18.2v2M2.8 9.2h2.6M2.8 13h2.6M18.6 9.2h2.6M18.6 13h2.6"/>
      <circle cx="12" cy="12.3" r="2.7"/>
    </svg>`;
  return icon;
}

function renderThumbnail(canvas, type) {
  const density = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(128, Math.round(canvas.clientWidth * density));
  const height = Math.max(88, Math.round(canvas.clientHeight * density));
  canvas.width = width;
  canvas.height = height;

  try {
    const result = thumbnail(canvas, type);
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {
    canvas.classList.add("is-unavailable");
  }
}

function makeCard(item, onAdd) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "part-card";
  card.draggable = true;
  card.dataset.type = item.type;
  card.setAttribute("aria-label", `Add ${item.name}`);

  const preview = document.createElement("span");
  preview.className = "part-card__preview";
  const canvas = document.createElement("canvas");
  canvas.className = "part-card__canvas";
  canvas.setAttribute("aria-hidden", "true");
  preview.append(canvas);

  const name = document.createElement("span");
  name.className = "part-card__name";
  name.textContent = item.name;

  const descriptor = document.createElement("span");
  descriptor.className = "part-card__descriptor";
  descriptor.textContent = item.descriptor;

  card.append(preview, name, descriptor);

  let addedByDrag = false;
  card.addEventListener("click", () => {
    if (addedByDrag) {
      addedByDrag = false;
      return;
    }
    onAdd(item.type);
  });
  card.addEventListener("dragstart", (event) => {
    addedByDrag = true;
    event.dataTransfer?.setData("application/x-circuit-lab-part", item.type);
    event.dataTransfer?.setData("text/plain", item.type);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
    card.classList.add("is-dragging");
  });
  card.addEventListener("dragend", () => {
    card.classList.remove("is-dragging");
    window.setTimeout(() => {
      addedByDrag = false;
    }, 0);
  });

  requestAnimationFrame(() => renderThumbnail(canvas, item.type));
  return card;
}

/**
 * Mount the searchable component library into a sidebar container.
 * Returns a function that removes the mounted library and its listeners.
 */
export function mountLibrary(container, onAdd, onClose) {
  if (!(container instanceof Element)) {
    throw new TypeError("mountLibrary requires a valid container element.");
  }

  const addPart = typeof onAdd === "function" ? onAdd : () => {};
  const parts = normalizedCatalog();
  const expanded = new Set(GROUPS);

  const root = document.createElement("aside");
  root.className = "part-library";
  root.setAttribute("aria-label", "Component library");

  const header = document.createElement("header");
  header.className = "part-library__header";

  const heading = document.createElement("div");
  heading.className = "part-library__heading";
  heading.append(libraryIcon());
  const title = document.createElement("h2");
  title.textContent = "Component Library";
  heading.append(title);
  if (onClose) {
    const close = document.createElement("button");
    close.type = "button";
    close.className = "part-library__close";
    close.textContent = "×";
    close.setAttribute("aria-label", "Close component library");
    close.onclick = onClose;
    heading.append(close);
  }

  const searchWrap = document.createElement("label");
  searchWrap.className = "part-library__search";
  const searchIcon = document.createElement("span");
  searchIcon.className = "part-library__search-icon";
  searchIcon.setAttribute("aria-hidden", "true");
  searchIcon.textContent = "⌕";
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "Search components…";
  search.autocomplete = "off";
  search.setAttribute("aria-label", "Search components");
  searchWrap.append(searchIcon, search);
  header.append(heading, searchWrap);

  const content = document.createElement("div");
  content.className = "part-library__content";
  root.append(header, content);

  function render() {
    const query = search.value.trim().toLocaleLowerCase("en");
    content.replaceChildren();

    for (const groupName of GROUPS) {
      const groupItems = parts.filter((item) => item.category === groupName);
      const aliases = {usrp:"sdr radio ettus",amp:"amplifier gain pa lna",rfFilter:"filter bandpass",arduino:"uno microcontroller",fpga:"hdl verilog",led:"diode light"};
      const visible = groupItems.filter(item => [item.name, item.type, item.descriptor, aliases[item.type]].join(" ").toLocaleLowerCase("en").includes(query));
      if (visible.length === 0) continue;

      const section = document.createElement("section");
      section.className = "part-group";
      const groupId = `part-group-${groupName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "part-group__toggle";
      toggle.setAttribute("aria-controls", groupId);
      const isOpen = query ? true : expanded.has(groupName);
      toggle.setAttribute("aria-expanded", String(isOpen));

      const label = document.createElement("span");
      label.className = "part-group__label";
      const chevron = document.createElement("span");
      chevron.className = "part-group__chevron";
      chevron.setAttribute("aria-hidden", "true");
      chevron.textContent = "›";
      const labelText = document.createElement("span");
      labelText.textContent = groupName;
      label.append(chevron, labelText);

      const count = document.createElement("span");
      count.className = "part-group__count";
      count.textContent = String(query ? visible.length : groupItems.length);
      toggle.append(label, count);

      const grid = document.createElement("div");
      grid.className = "part-group__grid";
      grid.id = groupId;
      grid.hidden = !isOpen;
      visible.forEach((item) => grid.append(makeCard(item, addPart)));

      toggle.addEventListener("click", () => {
        if (expanded.has(groupName)) expanded.delete(groupName);
        else expanded.add(groupName);
        render();
      });

      section.append(toggle, grid);
      content.append(section);
    }

    if (!content.children.length) {
      const empty = document.createElement("p");
      empty.className = "part-library__empty";
      empty.textContent = "No components found";
      content.append(empty);
    }
  }

  search.addEventListener("input", render);
  container.replaceChildren(root);
  render();

  return () => {
    search.removeEventListener("input", render);
    root.remove();
  };
}
