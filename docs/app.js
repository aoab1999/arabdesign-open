"use strict";

const byId = id => document.getElementById(id);
const sample = [
  {name: "ليان أحمد", subtitle: "المشاركة في برنامج التعلّم والإبداع"},
  {name: "يوسف خالد", subtitle: "المشاركة في ورشة التصميم"},
  {name: "مريم حسن", subtitle: "المشاركة في معرض المشاريع"}
];
let recipients = sample;
const logos = {primary: null, secondary: null};
const fields = ["layout", "title", "intro", "body", "role", "signer", "org"];
const format = new Intl.NumberFormat("ar-SA");
const maxRecipients = 500;

function parseCsv(source) {
  source = source.replace(/^\uFEFF/, "");
  const header = source.split(/\r?\n|\r/).find(line => line.trim()) ?? "";
  const separator = !header.includes(",") && header.includes(";") ? ";" : ",";
  const rows = [];
  let row = [], field = "", quoted = false, closed = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        field += char;
      }
      continue;
    }
    if (char === separator || char === "\r" || char === "\n") {
      row.push(field.trim());
      field = "";
      closed = false;
      if (char !== separator) {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (char === "\r" && source[index + 1] === "\n") index++;
      }
    } else if (char === '"' && !field && !closed) {
      quoted = true;
    } else if (closed || char === '"') {
      throw new Error("تحقّق من علامات الاقتباس في ملف CSV.");
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("يوجد حقل مقتبس غير مغلق في ملف CSV.");
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  const columns = (rows.shift() ?? []).map(cell => cell.toLowerCase());
  const name = columns.findIndex(cell => ["name", "الاسم"].includes(cell));
  const subtitle = columns.findIndex(cell => ["subtitle", "الوصف"].includes(cell));
  if (name < 0) throw new Error("أضف عمودًا بعنوان name أو الاسم.");
  if (!rows.length || rows.length > maxRecipients) {
    throw new Error("أدخل من اسم واحد إلى ٥٠٠ اسم في الدفعة.");
  }
  return rows.map((cells, index) => {
    if (cells.length !== columns.length || !cells[name] || cells[name].length > 120 ||
        (cells[subtitle]?.length ?? 0) > 150) {
      throw new Error(`تحقّق من عدد الحقول وطول الاسم والوصف في سجل البيانات رقم ${format.format(index + 1)}.`);
    }
    return {name: cells[name], subtitle: cells[subtitle] ?? ""};
  });
}

function drawCertificate(canvas, person, settings) {
  const context = canvas.getContext("2d");
  context.save();
  context.scale(canvas.width / 1000, canvas.height / 707.142857);
  context.direction = "rtl";
  context.textAlign = "center";
  context.textBaseline = "middle";
  const ink = "#17342b", gold = "#9c7546";

  function rule(x, y, width, color = gold) {
    context.fillStyle = color;
    context.fillRect(x, y, width, 1);
  }

  function line(value, x, y, size, width, color = ink, bold = false) {
    context.fillStyle = color;
    context.font = `${bold ? "bold " : ""}${size}px Tahoma, Arial, sans-serif`;
    const measured = context.measureText(value).width;
    if (measured > width) {
      context.font = `${bold ? "bold " : ""}${size * width / measured}px Tahoma, Arial, sans-serif`;
    }
    context.fillText(value, x, y, width);
  }

  function paragraph(value, x, y, width, initialSize, maxLines, color = ink) {
    let size = initialSize;
    let lines;
    do {
      context.font = `${size}px Tahoma, Arial, sans-serif`;
      lines = [];
      for (const block of value.trim().split(/\n/)) {
        let current = "";
        for (const word of block.trim().split(/\s+/)) {
          const candidate = current ? current + " " + word : word;
          if (current && context.measureText(candidate).width > width) {
            lines.push(current);
            current = word;
          } else {
            current = candidate;
          }
        }
        lines.push(current);
      }
      if (lines.length <= maxLines) break;
      size--;
    } while (size >= 12);
    if (lines.length > maxLines) {
      lines.splice(maxLines - 1, Infinity, lines.slice(maxLines - 1).join(" "));
    }
    lines.forEach((value, index) => {
      line(value, x, y + (index - (lines.length - 1) / 2) * (size + 10), size, width, color);
    });
  }

  function logo(image, x) {
    if (!image) {
      context.fillStyle = "#e5ece5";
      context.beginPath();
      context.arc(x, 112, 24, 0, Math.PI * 2);
      context.fill();
      line("◆", x, 112, 21, 40);
      return;
    }
    const scale = Math.min(108 / image.naturalWidth, 65 / image.naturalHeight);
    const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
    context.drawImage(image, x - width / 2, 112 - height / 2, width, height);
  }

  context.fillStyle = "#fdfaf1";
  context.fillRect(0, 0, 1000, 708);
  context.strokeStyle = ink;
  context.lineWidth = 2;
  context.strokeRect(20, 20, 960, 667);
  context.strokeStyle = "#b99a70";
  context.lineWidth = 1;
  context.strokeRect(32, 32, 936, 643);
  for (const [x, y] of [[53, 53], [947, 53], [53, 654], [947, 654]]) {
    line("◆", x, y, 15, 30, gold);
  }

  if (settings.layout === "label") {
    logo(settings.primary, 606);
    context.fillStyle = "#b99a70";
    context.fillRect(538, 90, 1, 44);
    paragraph(settings.org, 433, 112, 185, 18, 3);
  } else if (settings.layout === "dual") {
    logo(settings.primary, 864);
    logo(settings.secondary, 136);
  } else {
    logo(settings.primary, 500);
  }

  line(settings.title, 500, 210, 55, 825, ink, true);
  rule(408, 265, 184);
  line(settings.intro, 500, 315, 23, 820);
  line(person.name, 500, 381, 50, 825, ink, true);
  line(person.subtitle, 500, 430, 21, 800, gold);
  paragraph(settings.body, 500, 501, 760, 23, 4);
  if (settings.role || settings.signer) {
    rule(157, 596, 165);
    line(settings.role, 240, 618, 18, 290);
    line(settings.signer, 240, 646, 19, 290, ink, true);
  }
  context.restore();
}

function currentSettings() {
  return {...Object.fromEntries(fields.map(id => [id, byId(id).value.trim()])), ...logos};
}

function update() {
  const settings = currentSettings();
  byId("org-field").hidden = settings.layout !== "label";
  byId("secondary-field").hidden = settings.layout !== "dual";
  const person = recipients[Number(byId("recipient").value)];
  byId("sheet").setAttribute("aria-label", `معاينة الشهادة باسم ${person.name}`);
  drawCertificate(byId("sheet"), person, settings);
}

function displayRecipients(list) {
  recipients = list;
  byId("recipient").replaceChildren(...recipients.map((person, index) => new Option(person.name, index)));
  byId("count").textContent = `عدد الشهادات · ${format.format(list.length)}`;
  update();
}

const status = message => { byId("status").textContent = message; };

byId("csv").addEventListener("change", async event => {
  const input = event.currentTarget;
  const file = input.files[0];
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error("الحد الأقصى لملف CSV هو ٢ ميغابايت.");
    const source = new TextDecoder("utf-8", {fatal: true}).decode(await file.arrayBuffer());
    if (input.files[0] !== file) return;
    displayRecipients(parseCsv(source));
    status("تم استيراد الأسماء.");
  } catch (error) {
    if (input.files[0] !== file) return;
    const message = error instanceof TypeError ? "احفظ الملف بصيغة CSV بترميز UTF-8." : error.message;
    status(message);
    input.value = "";
  }
});

for (const id of ["primary", "secondary"]) {
  const input = byId(id);
  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "link";
  clear.textContent = "إزالة الشعار";
  clear.hidden = true;
  input.after(clear);
  clear.addEventListener("click", () => {
    input.value = "";
    logos[id] = null;
    clear.hidden = true;
    update();
  });
  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    let url;
    try {
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 8_000_000) {
        throw new Error("اختر صورة PNG أو JPEG أو WebP بحجم لا يتجاوز ٨ ميغابايت.");
      }
      const image = new Image();
      url = URL.createObjectURL(file);
      image.src = url;
      await image.decode();
      if (input.files[0] !== file) return;
      logos[id] = image;
      clear.hidden = false;
      status("");
      update();
    } catch (error) {
      if (input.files[0] !== file) return;
      input.value = "";
      status(error.name === "EncodingError" ? "تعذّرت قراءة صورة الشعار." : error.message);
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  });
}

byId("reset").addEventListener("click", () => {
  byId("csv").value = "";
  displayRecipients(sample);
  status("تمت استعادة الأسماء التجريبية.");
});
byId("recipient").addEventListener("change", update);
for (const id of fields) byId(id).addEventListener("input", update);

byId("png").addEventListener("click", () => {
  const person = recipients[Number(byId("recipient").value)];
  byId("sheet").toBlob(blob => {
    if (!blob) {
      status("تعذّر إنشاء ملف PNG.");
      return;
    }
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = "شهادة-" + person.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-") + ".png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }, "image/png");
});

byId("pdf").addEventListener("click", async () => {
  const button = byId("pdf");
  const target = byId("print-area");
  const urls = [];
  const cleanup = () => {
    target.replaceChildren();
    urls.forEach(url => URL.revokeObjectURL(url));
    button.disabled = false;
  };
  button.disabled = true;
  status("جارٍ إعداد صفحات الطباعة…");
  try {
    const settings = currentSettings();
    const batch = recipients;
    const canvas = document.createElement("canvas");
    canvas.width = 1400;
    canvas.height = 990;
    for (const person of batch) {
      drawCertificate(canvas, person, settings);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error("تعذّر تجهيز صفحة للطباعة.");
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const image = new Image();
      image.src = url;
      await image.decode();
      target.append(image);
    }
    status("اختر «حفظ بصيغة PDF» من نافذة الطباعة.");
    window.addEventListener("afterprint", cleanup, {once: true});
    window.print();
  } catch {
    status("تعذّر تجهيز الدفعة. جرّب ملف CSV بعدد أسماء أقل.");
    window.removeEventListener("afterprint", cleanup);
    cleanup();
  }
});

displayRecipients(sample);
