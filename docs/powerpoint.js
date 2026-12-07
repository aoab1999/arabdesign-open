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
let template, names = [], previewVersion = 0, fontFace;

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

function exportDeck(files, number, people) {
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
  const relationBytes = encodeXml(slideRels);
  people.forEach((name, index) => {
    const n = index + 1, id = "rId" + (1000 + n);
    const {doc: page, shapes} = slide(files, number);
    const runs = tags(shapes[3], drawing, "t");
    runs[0].textContent = name;
    for (const run of runs.slice(1)) run.textContent = "";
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

function setPeople(people) {
  names = people;
  element("person").replaceChildren(...names.map((name, index) => new Option(name, index)));
}

async function update() {
  const version = ++previewVersion;
  if (!template) return;
  try {
    const number = +element("model").value;
    const {shapes} = slide(template, number);
    const image = await createImageBitmap(new Blob([template.get(`ppt/media/image${number}.jpg`)], {type:"image/jpeg"}));
    try {
      if (version !== previewVersion) return;
      const canvas = element("preview"), ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "#428c8b";
      ctx.strokeRect(30, 30, 1140, 790);
      ctx.direction = "rtl";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const family = fontFace ? "ImportedCertificateFont" : '"Helvetica Neue W23 for SKY Reg","Helvetica Neue W23 for SKY",Arial';
      shapes.slice(0, 4).forEach((shape, index) => {
        const position = tags(shape, drawing, "off")[0], extent = tags(shape, drawing, "ext")[0];
        const width = +extent.getAttribute("cx") * 1200 / 10693400;
        const x = +position.getAttribute("x") * 1200 / 10693400 + width / 2;
        let y = +position.getAttribute("y") * 850 / 7569200;
        const size = index === 3 ? 39 : 27;
        ctx.font = `${size}px ${family}`;
        ctx.fillStyle = index === 3 ? "#3a2a7a" : "#000";
        const lines = index === 3 ? [names[+element("person").value]] : tags(shape, drawing, "p").flatMap(p => {
          const text = [...p.children].map(node => node.localName === "br" ? "\n" :
            tags(node, drawing, "t").map(run => run.textContent).join("")).join("");
          return text.split("\n");
        });
        for (const line of lines) {
          ctx.fillText(line ?? "", x, y, width - 8);
          y += size * 1.26;
        }
      });
      canvas.hidden = false;
    } finally { image.close(); }
  } catch (error) { status(error.message); }
}

element("template").addEventListener("change", async event => {
  const file = event.currentTarget.files[0];
  if (!file) return;
  try {
    const files = await unzip(file);
    for (const number of [1, 2, 3]) slide(files, number);
    if (element("template").files[0] !== file) return;
    template = files;
    if (!names.length) {
      const {shapes} = slide(files, +element("model").value);
      setPeople([tags(shapes[3], drawing, "t").map(run => run.textContent).join("")]);
    }
    element("download").disabled = false;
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
element("download").addEventListener("click", () => {
  try {
    const people = element("scope").value === "all" ? names : [names[+element("person").value]];
    const url = URL.createObjectURL(exportDeck(template, +element("model").value, people));
    const link = document.createElement("a");
    link.href = url;
    link.download = `شهادات-${people.length}.pptx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    status("تم تجهيز ملف PowerPoint.");
  } catch (error) { status(error.message); }
});
