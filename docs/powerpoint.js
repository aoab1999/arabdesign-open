"use strict";

const element = id => document.getElementById(id);
const decoder = new TextDecoder();
const encoder = new TextEncoder();
const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main";
const presentation = "http://schemas.openxmlformats.org/presentationml/2006/main";
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packaging = "http://schemas.openxmlformats.org/package/2006/relationships";
const content = "http://schemas.openxmlformats.org/package/2006/content-types";
const invalid = () => new Error("تعذّرت قراءة الملف. اختر قالب الشهادة الأصلي المتوافق.");
let template, names = [], previewVersion = 0, fontFace, logo;
const backgrounds = new Map();
const controls = ["intro", "body", "role", "signer", "org"];
const values = () => Object.fromEntries(controls.map(id => [id, element(id).value.trim()]));
const lines = text => text.split(/\r?\n/);
const textOf = shape => tags(shape, drawing, "p").flatMap(paragraph =>
  [...paragraph.children].map(node => node.localName === "br" ? "\n" :
    tags(node, drawing, "t").map(run => run.textContent).join("")).join("").split("\n"));


function decodeXml(bytes) {
  const doc = new DOMParser().parseFromString(decoder.decode(bytes), "application/xml");
  if (doc.querySelector("parsererror")) throw invalid();
  return doc;
}
const encodeXml = doc => encoder.encode(new XMLSerializer().serializeToString(doc));
const tags = (doc, namespace, tag) => [...doc.getElementsByTagNameNS(namespace, tag)];
const status = text => { element("status").textContent = text; };

async function unzip(file) {
  if (file.size > 20_000_000) throw invalid();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || end < bytes.length - 65557) throw invalid();
  const result = new Map();
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true), total = 0;
  for (let index = 0; index < count; index++) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw invalid();
    const method = view.getUint16(offset + 10, true);
    const compressed = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const length = view.getUint16(offset + 28, true);
    const local = view.getUint32(offset + 42, true);
    const path = decoder.decode(bytes.subarray(offset + 46, offset + 46 + length));
    if (view.getUint32(local, true) !== 0x04034b50 || total + size > 70_000_000) throw invalid();
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    let data = bytes.subarray(start, start + compressed);
    if (method === 8) {
      const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      data = new Uint8Array(size);
      let written = 0;
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          if (written + value.length > size) throw invalid();
          data.set(value, written);
          written += value.length;
        }
        if (written !== size) throw invalid();
      } finally {
        await reader.cancel();
      }
    } else if (method !== 0 || data.length !== size) throw invalid();
    total += size;
    if (!path.endsWith("/")) result.set(path, data);
    offset += 46 + length + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  return result;
}

const crcTable = Uint32Array.from({length: 256}, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function crc32(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 255];
  return (checksum ^ 0xffffffff) >>> 0;
}

function zip(files) {
  const archive = [], directory = [];
  let offset = 0, directorySize = 0;
  for (const [path, bytes] of files) {
    const name = encoder.encode(path);
    const header = new Uint8Array(30 + name.length), entry = new Uint8Array(46 + name.length);
    const local = new DataView(header.buffer), central = new DataView(entry.buffer);
    const checksum = crc32(bytes);
    local.setUint32(0, 0x04034b50, true);
    central.setUint32(0, 0x02014b50, true);
    for (const [view, index] of [[local, 4], [central, 6]]) {
      view.setUint16(index, 20, true);
      view.setUint16(index + 2, 0x0800, true);
      view.setUint16(index + 8, 0x0021, true);
      view.setUint32(index + 10, checksum, true);
      view.setUint32(index + 14, bytes.length, true);
      view.setUint32(index + 18, bytes.length, true);
      view.setUint16(index + 22, name.length, true);
    }
    central.setUint16(4, 20, true);
    central.setUint32(42, offset, true);
    header.set(name, 30);
    entry.set(name, 46);
    archive.push(header, bytes);
    directory.push(entry);
    offset += header.length + bytes.length;
    directorySize += entry.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.size, true);
  end.setUint16(10, files.size, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...archive, ...directory, end.buffer], {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  });
}

function slide(files, number) {
  const doc = decodeXml(files.get(`ppt/slides/slide${number}.xml`));
  const tree = tags(doc, presentation, "spTree")[0];
  const shapes = [...tree.children].filter(node => node.namespaceURI === presentation && node.localName === "sp");
  if (shapes.length < 4 || !shapes.slice(0, 4).every(shape => tags(shape, drawing, "t").length)) throw invalid();
  return {doc, shapes};
}

function replaceText(shape, entries) {
  if (textOf(shape).join("\n") === entries.join("\n")) return;
  const paragraphs = tags(shape, drawing, "p");
  entries.forEach((text, index) => {
    const paragraph = paragraphs[index] ?? paragraphs.at(-1).cloneNode(true);
    if (!paragraph.parentNode) paragraphs[0].parentNode.append(paragraph);
    const runs = tags(paragraph, drawing, "t");
    if (runs.length) runs[0].textContent = text;
    for (const run of runs.slice(1)) run.textContent = "";
    for (const br of tags(paragraph, drawing, "br")) br.remove();
  });
  for (const paragraph of paragraphs.slice(entries.length)) paragraph.remove();
}

function coordinates(shape, x, y, w, h) {
  const transform = tags(shape, drawing, "xfrm")[0];
  const position = tags(transform, drawing, "off")[0], size = tags(transform, drawing, "ext")[0];
  for (const [node, key, value] of [[position,"x",x],[position,"y",y],[size,"cx",w],[size,"cy",h]]) {
    node.setAttribute(key, Math.round(value));
  }
}

function identify(shape, id, label) {
  const properties = tags(shape,presentation,"cNvPr")[0];
  properties.setAttribute("id", id);
  properties.setAttribute("name", label);
  for (const extension of tags(properties, drawing, "extLst")) extension.remove();
}

function logoBounds(image) {
  const scale = Math.min(1200000 / image.width, 680000 / image.height);
  const w = image.width * scale, h = image.height * scale;
  return [620000 + (1200000 - w) / 2, 630000 + (680000 - h) / 2, w, h];
}

function exportDeck(files, number, people, settings = values(), second = logo) {
  const output = new Map([...files].filter(([key]) => !/^ppt\/(slides|notesSlides)\//.test(key)));
  const rels = decodeXml(files.get("ppt/_rels/presentation.xml.rels"));
  const doc = decodeXml(files.get("ppt/presentation.xml"));
  const types = decodeXml(files.get("[Content_Types].xml"));
  const slideIds = tags(doc, presentation, "sldIdLst")[0];
  for (const node of [...slideIds.children]) node.remove();
  for (const node of tags(rels, packaging, "Relationship")) {
    if (node.getAttribute("Type") === office + "/slide") node.remove();
  }
  for (const node of tags(types, content, "Override")) {
    const part = node.getAttribute("PartName");
    if (/^\/ppt\/(slides|notesSlides)\//.test(part)) node.remove();
    if (part === "/ppt/presentation.xml") node.setAttribute("ContentType",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml");
  }
  const slideRels = decodeXml(files.get(`ppt/slides/_rels/slide${number}.xml.rels`));
  for (const node of tags(slideRels, packaging, "Relationship")) {
    if (node.getAttribute("Type") === office + "/notesSlide") node.remove();
  }
  if (number === 3 && second) {
    output.set("ppt/media/arabdesign-logo.png", second.bytes);
    if (!tags(types, content, "Default").some(item => item.getAttribute("Extension") === "png")) {
      const png = types.createElementNS(content, "Default");
      png.setAttribute("Extension", "png");
      png.setAttribute("ContentType", "image/png");
      types.documentElement.prepend(png);
    }
    const image = slideRels.createElementNS(packaging, "Relationship");
    image.setAttribute("Id", "rId9002");
    image.setAttribute("Type", office + "/image");
    image.setAttribute("Target", "../media/arabdesign-logo.png");
    slideRels.documentElement.append(image);
  }
  const relationBytes = encodeXml(slideRels);
  people.forEach((name, index) => {
    const n = index + 1, id = "rId" + (1000 + n);
    const {doc: page, shapes} = slide(files, number);
    replaceText(shapes[0], lines(settings.body));
    replaceText(shapes[1], [settings.role, settings.signer]);
    replaceText(shapes[2], [settings.intro]);
    replaceText(shapes[3], [name]);
    const tree = shapes[0].parentNode;
    if (number === 2 && settings.org) {
      const org = shapes[2].cloneNode(true);
      identify(org, "9001", "اسم الجهة");
      coordinates(org, 3890000, 605000, 1710000, 800000);
      replaceText(org, lines(settings.org).slice(0, 4));
      for (const run of tags(org, drawing, "rPr")) {
        run.setAttribute("sz", "950");
        for (const color of tags(run, drawing, "srgbClr")) color.setAttribute("val", "17666D");
      }
      tree.append(org);
    }
    if (number === 3 && second) {
      const picture = tags(page, presentation, "pic")[0].cloneNode(true);
      identify(picture, "9002", "الشعار المقابل");
      coordinates(picture, ...logoBounds(second.image));
      for (const crop of tags(picture, drawing, "srcRect")) crop.remove();
      const blip = tags(picture, drawing, "blip")[0];
      blip.replaceChildren();
      blip.setAttributeNS(office, "r:embed", "rId9002");
      tree.append(picture);
    }
    const path = `ppt/slides/slide${n}.xml`;
    output.set(path, encodeXml(page));
    output.set(`ppt/slides/_rels/slide${n}.xml.rels`, relationBytes);
    const rel = rels.createElementNS(packaging, "Relationship");
    rel.setAttribute("Id", id);
    rel.setAttribute("Type", office + "/slide");
    rel.setAttribute("Target", `slides/slide${n}.xml`);
    rels.documentElement.append(rel);
    const item = doc.createElementNS(presentation, "p:sldId");
    item.setAttribute("id", String(255 + n));
    item.setAttributeNS(office, "r:id", id);
    slideIds.append(item);
    const type = types.createElementNS(content, "Override");
    type.setAttribute("PartName", "/" + path);
    type.setAttribute("ContentType", "application/vnd.openxmlformats-officedocument.presentationml.slide+xml");
    types.documentElement.append(type);
  });
  output.set("ppt/_rels/presentation.xml.rels", encodeXml(rels));
  output.set("ppt/presentation.xml", encodeXml(doc));
  output.set("[Content_Types].xml", encodeXml(types));
  return zip(output);
}

function importNames(text) {
  const separator = text.split(/\r?\n/)[0].includes(";") ? ";" : ",";
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let index = 0; index <= text.length; index++) {
    const char = text[index] ?? "\n";
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[index + 1] === '"') { field += '"'; index++; }
      else quoted = false;
    } else if (char === '"' && !field) quoted = true;
    else if (char === separator || char === "\n" || char === "\r") {
      row.push(field.trim());
      field = "";
      if (char !== separator) {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (char === "\r" && text[index + 1] === "\n") index++;
      }
    } else field += char;
  }
  const column = (rows.shift() ?? []).findIndex(value => ["name", "الاسم"].includes(value.toLowerCase()));
  const people = column < 0 ? [] : rows.map(row => row[column]);
  if (quoted || !people.length || people.length > 500 || people.some(name => !name || name.length > 120)) {
    throw new Error("استخدم CSV بترميز UTF-8 مع عمود name أو الاسم، ومن اسم واحد إلى ٥٠٠ اسم.");
  }
  return people;
}

function setPeople(people, write = true) {
  const current = names[+element("person").value];
  names = people;
  if (write) element("names").value = people.join("\n");
  element("person").replaceChildren(...names.map((name, index) => new Option(name, index)));
  if (names.includes(current)) element("person").value = names.indexOf(current);
  refreshButtons();
}

function refreshButtons() {
  element("names-csv").disabled = !names.length;
  for (const id of ["download", "png", "print"]) element(id).disabled = !template || !names.length;
}

function model() { return Number(element("model").value); }
function selectedNames() {
  const current = names[+element("person").value];
  return element("scope").value === "all" ? [...names] : [current];
}
function settingsForShape(settings, index, name) {
  return [lines(settings.body), [settings.role, settings.signer], [settings.intro], [name]][index];
}

function draw(canvas, image, shapes, number, name, settings, second, family) {
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.scale(canvas.width / 1200, canvas.height / 850);
  ctx.drawImage(image, 0, 0, 1200, 850);
  ctx.strokeStyle = "#428c8b";
  ctx.strokeRect(30, 30, 1140, 790);
  for (const [x, y, direction] of [[0, 0, 1], [1200, 850, -1]]) {
    ctx.fillStyle = "#3a2a7a";
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + direction * 360, y);
    ctx.lineTo(x + direction * 335, y + direction * 25);
    ctx.lineTo(x + direction * 25, y + direction * 25);
    ctx.lineTo(x + direction * 25, y + direction * 231);
    ctx.lineTo(x, y + direction * 258);
    ctx.fill();
    ctx.fillStyle = "#4d66a0";
    ctx.fillRect(direction > 0 ? x + 200 : x - 360, direction > 0 ? y : y - 25, 160, 25);
    ctx.fillStyle = "#5aaac5";
    ctx.fillRect(direction > 0 ? x : x - 23, direction > 0 ? y + 317 : y - 485, 23, 146);
  }
  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  function write(text, x, y, width, size, lineHeight, color) {
    ctx.font = `${size}px ${family}`;
    ctx.fillStyle = color;
    for (const line of text) {
      ctx.fillText(line, x, y, width);
      y += lineHeight;
    }
  }
  shapes.slice(0, 4).forEach((shape, index) => {
    const transform = tags(shape, drawing, "xfrm")[0];
    const position = tags(transform, drawing, "off")[0], extent = tags(transform, drawing, "ext")[0];
    const width = +extent.getAttribute("cx") * 1200 / 10693400;
    const x = +position.getAttribute("x") * 1200 / 10693400 + width / 2;
    const y = +position.getAttribute("y") * 850 / 7569200;
    const entries = settingsForShape(settings, index, name);
    const size = index === 3 ? 39 : Math.min(27, 140 / Math.max(1, entries.length));
    write(entries, x, y, width - 8, size, size * 1.27, index === 3 ? "#3a2a7a" : "#000");
  });
  if (number === 2 && settings.org) {
    write(lines(settings.org).slice(0, 4), 532, 71, 191, 14, 16, "#17666d");
    ctx.fillRect(640, 73, 1, 63);
  }
  if (number === 3 && second) {
    const [x, y, w, h] = logoBounds(second.image);
    ctx.drawImage(second.image, x * 1200 / 10693400, y * 850 / 7569200, w * 1200 / 10693400, h * 850 / 7569200);
  }
  ctx.restore();
}

async function drawingContext() {
  const files = template, number = model();
  const settings = values(), second = logo;
  const family = fontFace ? "ImportedCertificateFont" : '"Helvetica Neue W23 for SKY Reg","Helvetica Neue W23 for SKY",Arial';
  if (!backgrounds.has(number)) {
    backgrounds.set(number, createImageBitmap(new Blob([files.get(`ppt/media/image${number}.jpg`)], {type:"image/jpeg"})));
  }
  const image = await backgrounds.get(number);
  const {shapes} = slide(files, number);
  return (canvas, name) => draw(canvas, image, shapes, number, name, settings, second, family);
}

async function update() {
  const version = ++previewVersion;
  element("org-field").hidden = model() !== 2;
  element("logo-field").hidden = model() !== 3;
  if (!template) return;
  try {
    const paint = await drawingContext();
    if (version !== previewVersion) return;
    const canvas = element("preview");
    paint(canvas, names[+element("person").value] ?? "");
    canvas.hidden = false;
  } catch (error) { status(error.message); }
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

element("template").addEventListener("change", async event => {
  const file = event.currentTarget.files[0];
  if (!file) return;
  try {
    const files = await unzip(file);
    for (const number of [1, 2, 3]) slide(files, number);
    if (element("template").files[0] !== file) return;
    template = files;
    backgrounds.clear();
    const {shapes} = slide(files, model());
    element("body").value = textOf(shapes[0]).join("\n");
    const [role, signer] = textOf(shapes[1]);
    element("role").value = role ?? "";
    element("signer").value = signer ?? "";
    element("intro").value = textOf(shapes[2]).join(" ");
    if (!names.length) setPeople([textOf(shapes[3]).join(" ").trim()]);
    refreshButtons();
    status("تم فتح القالب محليًا. يحافظ تنزيل PowerPoint على عناصر الشريحة الأصلية.");
    update();
  } catch (error) { status(error.message); }
});
element("font").addEventListener("change", async event => {
  const file = event.currentTarget.files[0];
  if (!file) return;
  try {
    if (file.size > 10_000_000) throw new Error("حجم ملف الخط كبير.");
    const candidate = await new FontFace("ImportedCertificateFont", await file.arrayBuffer()).load();
    if (element("font").files[0] !== file) return;
    if (fontFace) document.fonts.delete(fontFace);
    fontFace = candidate;
    document.fonts.add(fontFace);
    status("تم تحميل الخط محليًا للمعاينة. يحتفظ ملف PowerPoint بخط القالب الأصلي.");
    update();
  } catch (error) { status(error.message); }
});
element("csv").addEventListener("change", async event => {
  const file = event.currentTarget.files[0];
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error("حجم ملف CSV كبير.");
    const people = importNames(new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer()));
    if (element("csv").files[0] !== file) return;
    setPeople(people);
    status(`تم استيراد ${people.length.toLocaleString("ar-SA")} اسم.`);
    update();
  } catch (error) { status(error.message); }
});
for (const id of ["model", "person"]) element(id).addEventListener("change", update);
for (const id of controls) element(id).addEventListener("input", update);
element("names").addEventListener("input", () => {
  const people = lines(element("names").value).map(name => name.trim()).filter(Boolean);
  if (people.length > 500 || people.some(name => name.length > 120)) {
    setPeople([], false);
    status("الحد الأقصى ٥٠٠ اسم و١٢٠ حرفًا للاسم.");
  } else {
    setPeople(people, false);
    status(people.length ? `عدد الشهادات · ${people.length.toLocaleString("ar-SA")}` : "أضف اسمًا للمعاينة والتصدير.");
  }
  update();
});

element("names-csv").addEventListener("click", () => {
  const csv = "\uFEFFname\r\n" + names.map(name => '"' + name.replaceAll('"', '""') + '"').join("\r\n");
  download(new Blob([csv], {type:"text/csv;charset=utf-8"}), "الأسماء.csv");
});

element("logo").addEventListener("change", async () => {
  const input = element("logo"), file = input.files[0];
  if (!file) { logo = null; update(); return; }
  try {
    if (file.size > 8_000_000 || !["image/png","image/jpeg","image/webp"].includes(file.type)) {
      throw new Error("اختر صورة PNG أو JPEG أو WebP حتى ٨ ميغابايت.");
    }
    const original = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 900 / original.width, 900 / original.height);
    canvas.width = Math.max(1, Math.round(original.width * scale));
    canvas.height = Math.max(1, Math.round(original.height * scale));
    canvas.getContext("2d").drawImage(original, 0, 0, canvas.width, canvas.height);
    original.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const image = await createImageBitmap(blob);
    if (input.files[0] !== file) { image.close(); return; }
    logo = {bytes, image};
    update();
  } catch (error) { status(error.message); }
});

element("download").addEventListener("click", () => {
  try {
    const people = selectedNames();
    download(exportDeck(template, model(), people), `شهادات-${people.length}.pptx`);
    status("تم تجهيز ملف PowerPoint.");
  } catch (error) { status(error.message); }
});

element("png").addEventListener("click", async () => {
  try {
    const paint = await drawingContext(), canvas = document.createElement("canvas");
    canvas.width = 2100;
    canvas.height = 1485;
    paint(canvas, names[+element("person").value]);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    download(blob, "شهادة.png");
  } catch (error) { status(error.message); }
});

element("print").addEventListener("click", async () => {
  const button = element("print"), target = element("print-area"), urls = [];
  const cleanup = () => {
    target.replaceChildren();
    urls.forEach(url => URL.revokeObjectURL(url));
    refreshButtons();
  };
  button.disabled = true;
  status("جارٍ تجهيز صفحات الطباعة…");
  try {
    const people = selectedNames(), paint = await drawingContext();
    const canvas = document.createElement("canvas");
    canvas.width = 1400;
    canvas.height = 990;
    for (const name of people) {
      paint(canvas, name);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const image = new Image();
      image.src = url;
      await image.decode();
      target.append(image);
    }
    status("اختر «حفظ بصيغة PDF» من نافذة الطباعة.");
    window.addEventListener("afterprint", cleanup, {once:true});
    window.print();
  } catch (error) {
    window.removeEventListener("afterprint", cleanup);
    cleanup();
    status(error.message);
  }
});
