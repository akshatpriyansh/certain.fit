// This prototype never opens a microphone, camera, network connection or account store.
(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = text => String(text ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const copy = value => JSON.parse(JSON.stringify(value));
  const icons = {
    expand:"M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5", down:"m6 9 6 6 6-6", back:"m15 5-7 7 7 7",
    next:"M3 12h17m-7-7 7 7-7 7", right:"m9 5 7 7-7 7", send:"M12 21V4m-7 7 7-7 7 7", reset:"M3 4v6h6M3 10a9 9 0 1 1 2 9",
    mic:"M8 6a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0ZM5 10v2a7 7 0 0 0 14 0v-2m-7 9v3",
    type:"M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 4h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8",
    voice:"M2 10v4M6 6v12M10 2v20M14 7v10M18 4v16M22 10v4", undo:"m9 4-6 6 6 6M3 10h11a6 6 0 0 1 0 12h-1",
    edit:"m14 6 4 4M4 20l5-1L21 7a2.8 2.8 0 0 0-4-4L5 15Z", add:"M5 12h14M12 5v14", close:"M6 6l12 12M18 6 6 18",
    check:"m4 12 5 5L20 6", stop:"M6 6h12v12H6z", tick:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-13 0 3 3 5-6",
    lock:"M7 10V7a5 5 0 1 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM12 15v2",
    phone:"M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2ZM11 18h2",
    cloud:"M6 19a5.5 5.5 0 1 1 .5-11A7 7 0 0 1 20 10a4.7 4.7 0 0 1-1 9ZM9 13l2 2 4-4",
    offline:"M3 3l18 18M2 8c1.4-1.1 2.2-1.6 3.7-2.2M10 5a16 16 0 0 1 12 3m-17 4a11 11 0 0 1 4-2m5.5 0a11 11 0 0 1 4.5 2M8 16a6 6 0 0 1 7.3-.4M12 20h.1",
    shield:"M12 2c3 2 5 3 9 3v7q0 6-9 10-9-4-9-10V5q5-.5 9-3Zm-4 10 3 3 5-6",
    time:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
    scales:"M4 8a8 5 0 1 0 16 0 8 5 0 1 0-16 0M5 10l-2 9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2L19 10M10 17h4",
    home:"M3 10l9-8 9 8v10a1 1 0 0 1-1 1h-5v-8H9v8H4a1 1 0 0 1-1-1Z",
    lift:"m6 3-3 3m18 12-3 3M3 9l6-6 3 3-6 6Zm9 9 6-6 3 3-6 6ZM9 9l6 6",
    plan:"M8 5H5v16h14V5h-3M8 3h8v4H8Zm0 9h.1m3 0h5m-8 4h.1m3 0h5",
    nutrition:"M4 3v5a4 4 0 0 0 8 0V3M8 3v18M20 3c-4 1-5 5-5 10h5m0-10v18",
    sparkle:"M10 5c1.6 6.4 2.6 7.4 9 9-6.4 1.6-7.4 2.6-9 9-1.6-6.4-2.6-7.4-9-9 6.4-1.6 7.4-2.6 9-9ZM19 2v6m-3-3h6",
    book:"M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2Zm0 0v15",
    scan:"M3 8V4h5m8 0h5v4M3 16v4h5m8 0h5v-4M6 9v6m4-6v6m3-6v6m5-6v6",
    camera:"M4 6h3l2-3h6l2 3h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
    image:"M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1Zm-1 14 6-6 4 4 3-3 5 5M16 8h.1",
    search:"M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2 6 6 6",
    flame:"M12 2c0 5-7 7-7 13a7 7 0 0 0 14 0c0-2-1-6-3-7 0 3-1 4-2 4 1-4 0-7-2-10Z",
    label:"M6 3h12q2 0 2 2v14q0 2-2 2H6q-2 0-2-2V5q0-2 2-2Zm2 5h8m-8 4h8m-8 4h4",
    help:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-12-3c0-4 7-4 6 0-.2 2-3 2-3 5m0 3h.1",
    stopWatch:"M6 4h12l-1 5-5 3 5 3 1 5H6l1-5 5-3-5-3Z",
    flag:"M5 22V4q3-3 7 0t8 0v10q-4 3-8 0t-7 0",
    play:"M6 4l13 8-13 8Z", board:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  };
  const icon = key => `<svg viewBox="0 0 24 24" class="ico" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
  const themes = {
    Ember:   "0B0A09 181513 25201D 3B332E F8F5F1 B6ADA5 FF6B1A FF8C42 F5C469 58D5C9 2E1B12",
    Glacier: "06121A 0E222E 173242 2E5164 F0FAFE B0CCD9 6FE1F5 ACF2FF 64E8B8 FCD37D 133546",
    Orchid:  "120D1D 1F172E 2E2242 4E3B66 FBF6FF CFC0E3 C8A6FF E4CCFF FF8EC7 F9D978 362252",
    Grove:   "09140F 13241B 1F3528 3A5846 F6FBF3 B6CFC0 A8E48A D5F5B7 62D8C6 F5B963 243D29",
    Crimson: "14080B 241116 351921 572B37 FFF5F7 DAB4BE FF6476 FF9AA4 FFAB66 FBE088 3E1620",
    Gold:    "120F07 211B0D 312814 524424 FFFBF0 D9CAA8 F6C453 FFE08A 7AD9A8 FF8A65 382C11",
    Cobalt:  "070D1A 101B30 192946 2D4773 F2F7FF AFC2E2 6CA8FF A3C9FF 5CE1E6 FFB86B 16294D",
    Rose:    "160A13 261322 381D32 593150 FFF5FC DFB8D4 FF85C8 FFB3DE A99BFF FFC980 421B39",
  };
  function theme(name) {
    const keys = "canvas surface raised line ink muted accent bright companion spark glow".split(" ");
    themes[name].split(" ").forEach((hex,i) => document.body.style.setProperty("--"+keys[i],"#"+hex));
    document.body.style.setProperty("--art",`url(../../src/client-app/nutrition/assets/quick-meal-${name.toLowerCase()}.webp)`);
    $$("[data-theme]").forEach(button=>button.setAttribute("aria-pressed",button.dataset.theme===name));
    if ($("#theme")) $("#theme").value=name;
  }
  const art = (i=3) => `<span class="art" aria-hidden="true" style="--pos:${i*20}%"></span>`;
  const plate = key => `<span aria-hidden="true" class="plate ${key==="bowl"?"bowl":""}" style="--pos:${({oats:0,eggs:33.33,curry:66.67,curd:100})[key]||0}%"></span>`;
  const drawings = {
    rice:`<ellipse cx="28" cy="49" rx="15" ry="3" fill="#160d09" opacity=".35"/><path d="M20 42h16v6q-8 5-16 0z" fill="#e59045"/>
      <path d="M4 24h48c-1 15-10 22-24 22S5 38 4 24" fill="#559f9c"/><path d="M7 32q21 11 42 0" stroke="#f5d29d" stroke-width="3" fill="none"/>
      <ellipse cx="28" cy="24" rx="24" ry="10" fill="#f4bd7e"/><path d="M7 23c2-5 6-9 10-9 5-9 18-9 21-2 7 0 10 6 11 11-2 10-39 11-42 0" fill="#fff5d8"/>
      <path d="M12 22l4-3m4 6 4 1m-2-10 3-2m4 6 4 2m2-6 2-1m2 10 4-2M30 28l2-1" stroke="#e6c796" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M32 17Q44 2 48 7q-3 9-16 10" fill="#75a157"/>`,
    chicken:`<path d="M7 36C6 21 19 7 34 8q15 0 16 13c1 8-4 17-14 21l-15 6Q8 52 7 36" fill="#d17c56"/>
      <path d="M6 33C5 18 19 6 34 6q14 0 15 12c1 8-6 16-14 20l-15 6Q7 48 6 33" fill="#f5b593"/>
      <path d="M8 30q9-13 25-18 12-3 15 7Q42 7 30 13T8 30" fill="#ffdfc6"/>
      <path d="M15 33q7-9 21-13m-17 18q9-8 19-11" stroke="#e29072" stroke-width="2" stroke-linecap="round" fill="none"/>
      <path d="M33 45q8-13 17-6-7 10-17 6" fill="#8bad52"/><path d="M34 45q9-1 14 5-11 4-14-5" fill="#629048"/>`,
    thigh:`<path d="M30 30l9 10c0 6 5 10 8 7q3-2 1-6 5-4 0-7-4-1-6 2l-8-10" fill="#ffe6c6"/>
      <path d="M39 29C32 11 27 5 18 6 3 8 0 25 11 33q8 6 22 4Z" fill="#df794d"/>
      <path d="M36 30C30 14 26 6 16 8 4 10 4 25 15 30q8 3 18 4Z" fill="#f5ac6e"/><path d="M13 18q1-5 6-5" stroke="#ffe3be" stroke-width="4" stroke-linecap="round" fill="none"/>`,
    label:`<path d="M9 5h38l-2 9 2 33H9l2-33Z" fill="#f1bb58"/><path d="M8 5h40v7H8zm0 40h40v6H8z" fill="#c37336"/><rect x="14" y="16" width="28" height="25" rx="5" fill="#fff3cd"/><path d="M20 24h15m-15 5h15m-15 5h9" stroke="#9c5128" stroke-linecap="round" stroke-width="2.7"/>`,
    egg:`<ellipse cx="27" cy="30" rx="18" ry="23" transform="rotate(21 27 30)" fill="#d99b5e"/><ellipse cx="30" cy="30" rx="15" ry="21" transform="rotate(21 30 30)" fill="#fff4d0"/><circle cx="29" cy="34" r="10" fill="#ffac22"/><path d="M23 33q1-4 5-5" stroke="#ffe59a" stroke-width="3" stroke-linecap="round" fill="none"/>`,
  };
  function foodIcon(key,large=false) {
    const pos={mutton:0,curd:25,oil:50,onion:75,tomato:100}[key];
    const inside=pos!==undefined ? `<i style="--pos:${pos}%"></i>` :
      ["oats","curry","bowl"].includes(key) ? plate(key) : `<svg viewBox="0 0 56 56">${drawings[key]||drawings.label}</svg>`;
    return `<span aria-hidden="true" class="${large?"custom-hero":"food-icon"}">${inside}</span>`;
  }

  const chapters = ["Log a meal","New product","Other paths","Save & reuse"];
  const scenes = [
    ["Nutrition","Tap Log meal to slide a card over the diary. Your place in Nutrition stays put."],
    ["Describe your meal","Type a sentence or try the sample dictation. Tap Log meal to reveal ingredients in the same card."],
    ["Fill in the gaps","Choose when you weighed the rice. Tap Log meal again to jump to a missing weight, or use the mic to fill in the demo answers."],
    ["Meal details","Only now do we look up nutrition. Edit a weight, name the meal, or close the dialog to return to your ingredients. Save logs it once."],
    ["Choose the cut","Choose Breast and tap Log meal. A curry cut needs an edible meat weight."],
    ["Permission to look up","Only the missing product would go to OpenAI. Decline to scan a label or choose a generic match instead."],
    ["Fill in as results arrive","The three local matches stay editable while one product is checked. There is no misleading partial total."],
    ["Check the source","This sample product is cached independently of dinner. Review it, replace it, or report a wrong match."],
    ["Bone-in portion","The scale includes bones. Enter just the edible meat and the oil, or dictate the sample answer."],
    ["Offline or no match","Known rows stay in the draft. Use a general reference, enter a label, scan, or retry after reconnecting."],
    ["Read a label","This is a sample photo. Edit the values and basis, then enter the amount eaten. The photo never leaves the demo."],
    ["Review an estimate","A homemade dish is not dry lentils. Adjust this illustrative estimate or replace it with measured ingredients."],
    ["Make it yours","Edit the name or quantities. Save a recipe or discard the meal to see the product remembered separately."],
    ["Saved to the diary","The day updates only after Save. You can reopen the entry or go straight to its saved recipe."],
    ["Use a recipe again","Select a saved recipe. Changes affect this portion, not the original recipe."],
    ["Next time, on device","Changing the portion needs no repeat lookup. Only approved records would enter everyone’s catalogue."],
  ];
  const samples = [
    ["Chawal","100 g chawal, curd and some mustard oil"],
    ["Licious","200 g raw Licious chicken, 100 g cooked rice, 30 g curd and 8 g mustard oil"],
    ["Bone-in","350 g raw bone-in mutton, 30 g curd and some mustard oil"],
    ["Dal","150 g homemade dal, 100 g cooked rice"],
    ["Quick meal","60 g rolled oats, 150 g whole milk, 80 g banana, 10 g almonds"],
    ["Certain match","100 g cooked rajma, 100 g cooked rice"],
  ];
  // Frozen demo references: kcal, protein, total carbs and fat per 100 g; optional fibre, sodium, calcium and iron.
  const profiles = {
    "rice:after": ["White rice","rice","Cooked",[130,2.69,28.17,.28],"169757",[.4,1,10,.2]],
    "rice:before": ["White rice","rice","Dry",[365,7.13,79.95,.66],"169756",[1.3,5,28,.8]],
    "rajma:after": ["Rajma","curry","Boiled",[127,8.67,22.8,.5],"173740",[6.4,1,35,2.22]],
    "rajma:before": ["Rajma","curry","Dry",[333,23.58,60.01,.83],"175193"],
    "chana:after": ["Chickpeas","curry","Boiled",[164,8.86,27.42,2.59],"173757",[7.6,7,49,2.89]],
    "chana:before": ["Chickpeas","curry","Dry",[378,20.47,62.95,6.04],"173756"],
    "chicken:breast:before": ["Chicken breast","chicken","Raw · skinless",[120,22.5,0,2.62],"171077",[0,45,5,.37]],
    "chicken:breast:after": ["Chicken breast","chicken","Roasted · skinless",[165,31.02,0,3.57],"171477",[0,74,15,1.04]],
    "chicken:grilled:after": ["Chicken breast","chicken","Grilled · skinless",[151,30.54,0,3.17],"171534"],
    "chicken:thigh:before": ["Chicken thigh","thigh","Raw · skinless",[121,19.66,0,4.12],"173627"],
    "chicken:thigh:after": ["Chicken thigh","thigh","Roasted · skinless",[179,24.76,0,8.15],"172388"],
    "chicken:curry:before": ["Chicken meat","thigh","Raw · no skin or bones",[119,21.39,0,3.08],"171052"],
    "chicken:curry:after": ["Chicken meat","thigh","Roasted · no bones",[190,28.93,0,7.41],"171054"],
    "mutton:before": ["Mutton","mutton","Raw goat · meat only",[109,20.6,0,2.31],"175303",[0,82,13,2.83]],
    "mutton:after": ["Mutton","mutton","Roast goat · meat only",[143,27.1,0,3.03],"175304"],
    "egg:after": ["Boiled egg","egg","Without shell",[155,12.58,1.12,10.61],"173424",[0,124,50,1.19]],
    "egg:before": ["Whole egg","egg","Raw · without shell",[143,12.56,.72,9.51],"171287",[0,142,56,1.75]],
    curd:["Curd","curd","Plain · whole milk",[61,3.47,4.66,3.25],"171284",[0,46,121,.05]],
    mustard:["Mustard oil","oil","Pure oil",[884,0,0,100],"172337",[0,0,0,0]],
    olive:["Olive oil","oil","Pure oil",[884,0,0,100],"171413"],
    ghee:["Ghee","oil","Clarified butter",[876,.28,0,99.5],"2710168"],
    oats:["Rolled oats","oats","Dry",[379,13.15,67.7,6.52],"173904",[10.1,6,52,4.25]],
    banana:["Banana","oats","Peeled",[89,1.09,22.84,.33],"173944",[2.6,1,5,.26]],
    milk:["Whole milk","curd","3.25% fat",[61,3.15,4.78,3.27],"172217",[0,43,113,.03]],
    almonds:["Almonds","oats","Plain",[579,21.15,21.55,49.93],"170567",[12.5,1,269,3.71]],
    tomato:["Tomato","tomato","Raw",[18,.88,3.89,.2],"170457",[1.2,5,10,.27]],
    onion:["Onion","onion","Raw",[40,1.1,9.34,.1],"170000",[1.7,4,23,.21]],
    honey:["Honey","label","Plain",[304,.3,82.4,0],"169640"],
  };
  const product = {name:"Licious chicken breast",image:"chicken",detail:"Raw · boneless",values:[127,21.6,0,4.5],unit:"g",source:"Sample pack",kind:"product"};
  const dal = {name:"Homemade dal",image:"curry",detail:"Cooked · light tadka",values:[115,6,16,3],unit:"g",source:"AI estimate",kind:"estimate"};
  const labelSample = {name:"Plain curd",image:"curd",detail:"Plain · whole milk",values:[68,3.2,4.8,4],unit:"g",source:"Your label",kind:"label"};
  const labelOats = {name:"Rolled oats",image:"oats",detail:"Dry",values:[120,3.6,18,4.2],unit:"g",source:"Your label",kind:"label"};
  const nameFor = {rice:"Rice",curd:"Curd",mustard:"Mustard oil",olive:"Olive oil",oil:"Oil",chicken:"Chicken",mutton:"Mutton",dal:"Homemade dal",rajma:"Rajma",chana:"Chickpeas",egg:"Egg",oats:"Rolled oats",banana:"Banana",milk:"Whole milk",almonds:"Almonds",tomato:"Tomato",onion:"Onion",ghee:"Ghee",honey:"Honey"};
  const imageFor = {mustard:"oil",olive:"oil",ghee:"oil",milk:"curd",banana:"oats",almonds:"oats",dal:"curry",rajma:"curry",chana:"curry"};
  const valid = n => Number.isFinite(+n) && +n>=.1 && +n<=5000;
  const num = n => Number(n.toFixed(1));
  const fmt = (n,suffix=" g") => n==null?"—":num(n)+suffix;
  const scale = (values,quantity) => values.map(v=>v==null?null:v*quantity/100);
  const sum = lists => [0,1,2,3].map(i=>lists.every(v=>v[i]!=null)?lists.reduce((a,n)=>a+n[i],0):null);
  const kcal = n => n==null?"—":Math.round(n).toLocaleString("en-IN");
  const ready = row => row.food && !row.problem && valid(row.amount) && (!row.pack || +row.amount<=+row.pack);
  const resolved = rows => rows.length>0 && rows.every(ready);
  function total(meal) {
    if (!resolved(meal.rows)) return [null,null,null,null];
    const nutrients=sum(meal.rows.map(row=>scale(row.food.values,+row.amount)));
    if (meal.override!=null) nutrients[0]=meal.override;
    return nutrients;
  }
  const title = s => s.slice(0,1).toUpperCase()+s.slice(1);
  const display = r => r.food?.name || [r.brand, r.brand && r.kind==="chicken"?"chicken":nameFor[r.kind] || title(r.raw),r.cut==="curry"?"curry cut":r.cut==="grilled"?"breast":r.cut].filter(Boolean).join(" ");
  const image = r => r.food?.image || (r.cut==="thigh"||r.cut==="curry"?"thigh":imageFor[r.kind]||r.kind);
  const localKey = r => [r.kind,r.kind==="chicken"?r.cut:"",r.state].filter(Boolean).join(":");
  const identity = r => [r.brand,r.kind==="other"?r.raw.toLowerCase():localKey(r),r.unit].join("|");
  const requiresState = row => ["rice","egg","mutton","chicken","rajma","chana"].includes(row.kind);
  function reference(r) {
    const profile=profiles[localKey(r)];
    if (!profile || r.unit!=="g") return;
    const [name,image,detail,values,fdc,extras]=profile;
    return {name,image,detail,values,fdc,extras,kind:"reference",unit:"g",source:"USDA"};
  }
  function suggested(rows) {
    const has=name=>rows.some(r=>r.kind===name);
    if(rows.length===1) return display(rows[0]);
    if(has("chicken") && has("rice")) return "Chicken & rice";
    if(has("rice") && has("dal")) return "Dal chawal";
    if(has("rice") && has("rajma")) return "Rajma chawal";
    if(has("rice") && has("curd")) return "Curd rice";
    if(has("mutton") && has("curd")) return "Dahi mutton";
    if(has("oats") && has("banana")) return "Banana oat bowl";
    return rows.slice(0,2).map(display).join(" & ");
  }
  const dish = meal => plate(meal.rows.some(r=>r.kind==="rice")?"bowl":({mutton:"curry",chicken:"curry",egg:"eggs",curd:"curd",dal:"curry"})[meal.rows[0]?.kind]||"oats");

  // Small input vocabulary for the walkthrough. No nutrition profiles are read during clarification.
  const amountRE=/(-?\d+(?:\.\d+)?)\s*(kg|kilograms?|grams?|gms?|g|ml)\b/i;
  const weights = text => {
    const m=text.match(amountRE);
    return m ? {amount:+m[1]*(/^k/i.test(m[2])?1000:1),unit:m[2].toLowerCase()==="ml"?"ml":"g"} : {amount:"",unit:"g"};
  };
  const families = [
    ["dal",/\b(?:dal|daal|dhal)\b/i],["rice",/\b(?:chawal|chaval|rice|bhaat)\b|चावल/i],
    ["chicken",/\bchicken\b/i],["mutton",/\b(mutton|goat)\b/i],["curd",/\b(curd|dahi|yogh?urt)\b/i],
    ["rajma",/\b(rajma|kidney beans?)\b/i],["chana",/\b(chana|chickpeas?)\b/i],
    ["mustard",/\b(mustard oil|sarson ka tel)\b/i],["olive",/\bolive oil\b/i],["oil",/\b(oil|tel)\b/i],
    ["oats",/\boats?\b/i],["milk",/\bmilk\b/i],["banana",/\bbananas?\b/i],["egg",/\b(eggs?|anda)\b/i],
    ["onion",/\bonions?\b/i],["tomato",/\btomato(es)?\b/i],["ghee",/\bghee\b/i],
    ["almonds",/\balmonds?\b/i],["honey",/\bhoney\b/i],
  ];
  const family = text => families.find(([,re])=>re.test(text))?.[0] || "other";
  function preparation(text) {
    const weighed=text.match(/weighed\s*(?:(?:\d+(?:\.\d+)?)\s*(?:kg|g)\s*)?(before|after) cooking/i);
    if(weighed)return weighed[1].toLowerCase();
    const before=/\b(?:raw|dry|uncooked|kac+ha|before(?: cooking)?)\b|कच्च/i.test(text);
    const after=/\b(?:cooked|pakk?a hua|steamed|boiled|grilled|roasted|after(?: cooking)?)\b|पका/i.test(text);
    if (before===after) return "";
    return before?"before":"after";
  }
  function clauses(text) {
    return text.replace(/,\s*(?=weighed\b)/gi," ").split(/\s*[,;+\n&]\s*|\s+(?:and|plus|aur|with(?! (?:the )?bones?))\s+/i)
      .map(x=>x.trim()).filter(Boolean).flatMap(part=>{
        if(part.includes("(")||/\bweighed\b/i.test(part))return [part];
        const amounts=[...part.matchAll(new RegExp(amountRE,"ig"))];
        if(amounts.length<2)return [part];
        const split=amounts[0].index===0?amounts.slice(1).map(m=>m.index):amounts.slice(0,-1).map(m=>m.index+m[0].length);
        const chunks=[0,...split].map((i,j)=>part.slice(i,split[j]).trim());
        return chunks.every(t=>t.replace(amountRE,"").trim())?chunks:[part];
      });
  }
  function makeRow(text) {
    const kind=/\b(biryani|pulao|fried rice|butter chicken|rice flour|rice bran oil|rice noodles)\b/i.test(text)?"other":family(text);
    const brand=/\blicious\b/i.test(text)?"Licious":"";
    const cut=kind!=="chicken"?"":/thigh/i.test(text)?"thigh":/curry cut/i.test(text)?"curry":/breast/i.test(text)?(/grilled/i.test(text)?"grilled":"breast"):"";
    const bone=/bone[- ]in|with (?:the )?bones?/i.test(text)||cut==="curry";
    const state=requiresState({kind})?preparation(text):"";
    const edible=text.match(/\(([^)]*(?:meat|edible)[^)]*)\)/i);
    const weight=weights(text.replace(edible?.[0]||"",""));
    const raw=text.replace(edible?.[0]||"","").replace(amountRE,"").replace(/\b(?:i ate|i had|of|some|add|a little)\b/gi," ").replace(/[.!?]+$/,"").trim();
    return {kind,raw,brand,cut,bone,state,pack:bone?weight.amount:"",unit:weight.unit,amount:bone?weights(edible?.[1]||"").amount:weight.amount};
  }
  function makeMeal(text,name="",keep=true) {
    return {name,rows:clauses(text).map(makeRow),keep,override:null};
  }
  const missingAmount = r => !valid(r.amount)||(r.bone && (!!r.pack && r.amount>r.pack || r.unit!=="g"));
  const questions = r => [
    !r.food && r.kind==="chicken" && !r.cut && "cut",
    !r.food && r.kind==="oil" && "type",
    !r.food && requiresState(r) && !r.state && "state",
    missingAmount(r) && "amount",
  ].filter(Boolean);
  const missing = meal => meal.rows.reduce((n,r)=>n+questions(r).length,0);
  function pick(row,key,value) {
    if(key==="cut" && value==="curry" && !row.bone) {
      row.bone=true; row.pack=row.amount; row.amount="";
    } else if(key==="cut" && row.cut==="curry" && value!=="curry") {
      row.bone=false; row.amount=row.pack; row.pack="";
    }
    row[key]=value;
    delete row.food; delete row.problem; delete row.cached;
  }
  function localMeal(text,name) {
    const m=makeMeal(text,name,false);
    for(const r of m.rows) r.food=reference(r);
    return m;
  }
  const chickenText=samples[1][1].replace("Licious chicken","Licious boneless chicken breast");
  const riceText="100 g cooked rice, 30 g curd and 8 g mustard oil";
  const summaryNames=["Protein","Carbs","Fat"];
  const slots=["Breakfast","Lunch","Dinner","Snack"];
  function initial() {
    const recipes=[
      localMeal(samples[4][1],"Banana oat bowl"),
      localMeal("150 g cooked rajma, 180 g cooked rice, 60 g onion, 8 g ghee","Rajma chawal"),
      localMeal("150 g boiled egg, 75 g tomato, 40 g onion, 5 g ghee","Masala eggs"),
      localMeal("150 g curd, 15 g honey, 20 g almonds","Honey curd"),
    ];
    const entries=[0,1,3].map((index,i)=>({...copy(recipes[index]),slot:["Breakfast","Lunch","Snack"][i]}));
    return {recipes,entries,slot:"Dinner",view:"Meals",stage:"today",scene:0,text:samples[0][1],meal:makeMeal(""),index:0,history:[],
      mode:"Online",personal:new Map(),cache:new Map(),rejected:new Set(),jobs:new Map(),local:0,db:0,cloud:0,
      note:"No draft yet. Nothing to look up.",answer:"",change:"",last:null,editIndex:null,voice:false,scan:null,listed:false,attempted:false};
  }
  let s=initial(), chapter=0, live=false, currentTheme="Ember", voiceTimer;
  const frame = (inside,overlay="") => `<div class="frame${overlay?" previewing":""}"><div class="device"${overlay?" inert":""}><div class="phone">${inside}</div></div>${overlay}</div>`;
  const status = `<div class="status" aria-hidden="true">9:41
    <svg viewBox="0 0 75 14"><path d="M0 13V9h3v4zm5 0V7h3v6zm5 0V4h3v9zm5 0V1h3v12zM23 4q9-8 18 0l-2 2q-7-6-14 0zm3 3q6-5 12 0l-2 2q-4-3-8 0zm3 3q3-2.5 6 0l-3 3z"/>
    <rect x="47.5" y="1.5" width="24" height="11" rx="3" fill="none" stroke="currentColor" opacity=".6"/><rect x="49.5" y="3.5" width="20" height="7" rx="1.5"/><path d="M73 5q4 2 0 4Z"/></svg></div>`;
  const indicator='<div class="indicator" aria-hidden="true"></div>';
  const action = (id,label,cls="link",attr="")=>`<button type="button" class="${cls}" data-act="${id}" ${attr}>${label}</button>`;
  const link = (id,text,symbol,cls="")=>action(id,(symbol?icon(symbol):"")+text,"link "+cls);
  const primary = (id,text,symbol,blocked=false)=>action(id,text+(symbol?icon(symbol):""),"primary",blocked?"disabled":"");
  const alert='<p class="error" role="alert"></p>';
  const dock = html=>`<div class="dock">${alert}${html}</div>${indicator}`;
  const notice = (symbol,text,ok=false)=>`<div class="notice${ok?" ok":""}">${icon(symbol)}<div>${text}</div></div>`;
  const group = (label,info="")=>`<div class="between group"><h3 class="headline">${label}</h3><span class="tiny">${info}</span></div>`;
  const feature = (title,sub,illustration,eyebrow="")=>`<div class="feature"><div class="grow">${eyebrow?`<div class="eyebrow">${eyebrow}</div>`:""}<h2>${title}</h2>${sub?`<p class="sub">${sub}</p>`:""}</div>${illustration}</div>`;
  const option = (id,symbol,name,hint="")=>action(id,`${icon(symbol)}<span class="grow">${name}<span class="tiny">${hint}</span></span>${icon("right")}`,"card option");
  const fine = (key,caption)=>`<p class="tiny center">${icon(key)}${caption}</p>`;
  function slotPicker() {
    return `<label class="slot">Today · ${s.slot}${icon("down")}
      <select aria-label="Meal" data-slot>${slots.map(slot=>`<option${slot===s.slot?" selected":""}>${slot}</option>`).join("")}</select>
    </label>`;
  }
  function header(backTo="today",backLabel="Nutrition") {
    return `${status}<div class="top">${link(backTo,backLabel,"back")}${slotPicker()}</div>`;
  }
  function nav() {
    const tabs=[["home","Home"],["lift","Workouts"],["plan","Programme"],["nutrition","Nutrition"],["sparkle","Coaching"]];
    return `<div class="nav"><nav class="actions" aria-label="Meal actions">
      ${action("log",icon("voice")+"Log meal","")}${action("recipes",icon("book")+"Recipes","",s.stage==="recipes"?'aria-current="page"':"")}${action("scan",icon("scan")+"Scan","")}
      </nav><div class="tabs" aria-hidden="true">${tabs.map(([key,label])=>`<span class="${key==="nutrition"?"active":""}">${icon(key)}${label}</span>`).join("")}</div>${indicator}</div>`;
  }

  function mealButton(meal,i,saved=false) {
    const [energy,protein]=total(meal);
    const recent=!!s.last && (saved?s.last.recipe===i:s.last.index===i);
    const label=saved?(recent?"Just saved":""):meal.slot;
    return action(`${saved?"use":"entry"}:${i}`,`${dish(meal)}<span class="grow">
      ${label?`<span class="eyebrow">${label}</span>`:""}<strong>${esc(meal.name)}</strong>
      <span class="tiny">${kcal(energy)} kcal · ${protein==null?"Protein unknown":Math.round(protein)+" g protein"}</span></span>
      ${icon(saved?"next":"right")}`,`meal card${recent?" saved":""}`,`aria-label="${saved?"Use":"Edit"} ${esc(meal.name)}"`);
  }
  function today() {
    const totals=sum(s.entries.map(total));
    const targets=[135,240,67];
    const pct=Math.round(100*totals[0]/2100);
    const left=2100-Math.round(totals[0]);
    const stats=`<div class="card energy wash"><div class="row">
      <div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44"/><circle cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="${Math.min(pct,100)} 100"/></svg><b>${pct}%</b></div>
      <div><div class="eyebrow">${icon("flame")} Daily energy</div><h3>${kcal(Math.abs(left))} kcal ${left<0?"over":"left"}</h3><p class="muted">${kcal(totals[0])} of 2,100 kcal</p></div></div>
      <div class="targets">${summaryNames.map((n,i)=>`<div>${n}<b>${kcal(totals[i+1])} <small>/ ${targets[i]} g</small></b><i style="--fill:${Math.min(100,100*totals[i+1]/targets[i])}%"></i></div>`).join("")}</div></div>`;
    const order=s.entries.map((m,i)=>i);
    if(s.last)order.unshift(...order.splice(s.last.index,1));
    let content=group("Your meals",s.entries.length+" logged")+`<div class="stack">${order.map(i=>mealButton(s.entries[i],i)).join("")}</div>`;
    if(s.view==="Nutrients") content=group("Logged today")+facts(summaryNames.map((name,i)=>[name,fmt(totals[i+1])]));
    if(s.view==="Shopping"){
      const basket=new Map();
      for(const row of s.recipes.flatMap(recipe=>recipe.rows)){
        const key=display(row)+" · "+row.food.detail;
        const prev=basket.get(key)?.amount||0;
        basket.set(key,{amount:prev+(row.pack||row.amount),unit:row.unit});
      }
      content=group("From your recipes")+facts([...basket].map(([key,v])=>[esc(key),fmt(v.amount," "+v.unit)]));
    }
    return `${status}<div class="scroll diary"><div class="day">${feature("Nutrition","",art(1),"Today · Sun 20 Dec")}</div>
      <div class="segment">${["Meals","Shopping","Nutrients"].map(v=>action("view:"+v,v,"",`aria-pressed="${s.view===v}"`)).join("")}</div>
      ${stats}${content}</div>
      ${s.last?`<div class="toast between">${icon("tick")}<span class="grow">${s.last.slot} saved · ${kcal(s.last.kcal)} kcal</span>
      ${s.last.recipe!==null?action("recipes","View recipe",""):action(`entry:${s.last.index}`,"Edit","")}
      ${action("dismiss",icon("close"),"",`aria-label="Dismiss"`)}</div>`:""}${nav()}`;
  }
  function recipes() {
    return `${header()}<div class="scroll library"><div class="book feature"><div class="grow"><h2>My recipes</h2><p>Adjust today’s portion without changing the recipe.</p></div>${art(4)}</div>
      <label class="search card box">${icon("search")}<input type="search" data-search aria-label="Search recipes" placeholder="Search recipes or ingredients"></label>
      ${group("Recently saved",s.recipes.length+" recipes")}<div class="stack">${s.recipes.map((m,i)=>mealButton(m,i,true)).join("")}</div>
      <p class="sub more" hidden data-empty>No saved recipe matches this search.</p>${fine("lock","Private to your account")}</div>${nav()}`;
  }
  const wave=[5,9,16,7,13,22,37,18,10,16,27,41,33,17,25,50,31,43,23,14,19,12,7,21,14,26,39,28,52,43,17,27,13,9,18,28,21,15,9,15,23,12,7,4];
  function mealCard() {
    return `<div class="underlay" inert aria-hidden="true">${today()}</div>
      <div class="veil" data-dismiss></div>
      <section class="entry-card${s.listed?" expanded":""}" role="dialog" aria-modal="true" aria-label="Log meal">
        <div class="grab" aria-hidden="true"></div>
        <div class="card-top between">${slotPicker()}
          ${action("today",icon("close"),"close-card",'aria-label="Close meal card"')}</div>
        <div class="card-scroll scroll">
          <section class="description">
            <h2>Describe your meal</h2>
            <div class="note">
              <textarea aria-label="Meal description" maxlength="1200" spellcheck="false" placeholder="What did you eat?">${esc(s.text)}</textarea>
              <div class="wave" aria-hidden="true">${wave.map((height,i)=>`<i style="--bar:${height}px;--delay:${-.13*i}s"></i>`).join("")}</div>
              <div class="between entry-actions">
                ${action("voice",icon("mic")+"Dictate","mic")}
                ${action("photo",icon("camera")+"Scan label","quiet")}
              </div>
            </div>
            <p class="entry-error" role="alert"></p>
          </section>
          <section class="collected"${s.listed?"":" hidden"}>${s.listed?collected():""}</section>
        </div>
        <div class="card-footer">${primary("check","Log meal","next")}</div>${indicator}
      </section>`;
  }
  function fieldWeight(r,i,label) {
    return `<label class="grams${missingAmount(r)?" missing":""}"><input data-weight="${i}" type="number" inputmode="decimal" aria-label="${esc(label)} (${r.unit})" min="0.1" max="${r.pack||5000}" step="any" value="${esc(r.amount)}" placeholder="Enter">${r.unit}</label>`;
  }
  function composer(preflight=false) {
    return `<form class="composer" aria-label="${preflight?"Answer questions":"Edit this meal"}">
      ${action("replyMic",icon("mic"),"round mic",`aria-label="${preflight?"Dictate answers":"Dictate a change"}"`)}
      <input data-reply aria-label="${preflight?"Answer together":"Describe a change"}" autocomplete="off" placeholder="${preflight?"Type or dictate details…":"Say or type a change…"}" maxlength="500" value="${esc(s.answer)}">
      <button class="round go" aria-label="Apply reply" ${s.answer.trim()?"":"disabled"}>${s.answer.trim()?"Apply":icon("send")}</button></form>`;
  }
  function choice(i,key,val,label,current) {
    return action(`choose:${i}:${key}:${val}`,(val===current?icon("check"):"")+label,"choice",`aria-pressed="${current===val}"`);
  }
  function questionRow(r,i) {
    const needs=questions(r);
    const ask=r.ask||needs;
    const cut=ask.includes("cut"),type=ask.includes("type"),state=ask.includes("state");
    const hint=r.bone?(r.pack?`${r.pack} g pack · meat only`:"Meat without bones"):
      r.state==="before"?"Weighed before cooking":r.state==="after"?"Weighed after cooking":"";
    return `<li class="question" data-question="${i}"${needs.length?' data-missing="true"':""}>
      <div class="row">${foodIcon(image(r))}<div class="grow"><h3>${esc(display(r))}</h3>
        ${hint?`<span class="tiny">${hint}</span>`:""}
        <span class="field-error" data-issue="amount">${weightIssue(r)}</span></div>
        ${fieldWeight(r,i,r.bone?"Edible meat":display(r))}</div>
      ${cut?`<div class="decision" data-issue="cut"><p>Which cut did you use?</p><div class="choices cuts">
        ${[["breast","Breast","chicken"],["thigh","Thigh","thigh"],["curry","Curry cut","mutton"]].map(([val,label,img])=>choice(i,"cut",val,foodIcon(img)+label,r.cut)).join("")}</div></div>`:""}
      ${type?`<div class="decision" data-issue="type"><p>Which oil?</p><div class="choices">${choice(i,"kind","mustard","Mustard",r.kind)}${choice(i,"kind","olive","Olive",r.kind)}</div></div>`:""}
      ${state?`<div class="decision" data-issue="state"><p>When did you weigh it?</p><div class="choices">
        ${choice(i,"state","before","Before cooking",r.state)}${choice(i,"state","after","After cooking",r.state)}</div></div>`:""}
    </li>`;
  }
  function weightIssue(row) {
    if(!missingAmount(row))return "";
    if(row.bone&&row.pack&&+row.amount>+row.pack)return `Must be ${row.pack} g or less`;
    if(row.bone)return "Enter meat weight without bones";
    if(row.amount!=="")return `Use 0.1 to 5,000 ${row.unit}`;
    return row.unit==="ml"?"Volume missing":"Weight missing";
  }
  function collected() {
    return `<div class="between collect-title"><h2>Ingredients</h2>${link("editText","Edit text","edit")}</div>
      <div class="collect-status" role="status">${progress()}</div>
      <ul class="ingredients">${s.meal.rows.map(questionRow).join("")}</ul>
      ${alert}${composer(true)}`;
  }
  function progress() {
    const n=missing(s.meal);
    return n?`${icon("help")}${n===1?"1 detail missing":n+" details missing"}`:
      `${icon("tick")}All ${s.meal.rows.length===1?"details":s.meal.rows.length+" ingredients"} ready`;
  }
  function sampleAnswer() {
    const parts=[];
    for(const r of s.meal.rows) {
      const issues=questions(r);
      if(issues.includes("state")) parts.push(r.kind==="mutton"||r.kind==="chicken"?"Before cooking":"After cooking");
      if(issues.includes("cut")) parts.push("Breast");
      if(issues.includes("type")) parts.push("Mustard oil");
      if(issues.includes("amount")) {
        const quantity = r.bone?240:({curd:30,mustard:8,olive:8,oil:8,banana:90,onion:50})[r.kind]||100;
        parts.push(`${quantity} ${r.unit} ${r.bone?"meat":r.kind==="mustard"?"oil":display(r).toLowerCase()}`);
      }
    }
    return parts.join(", ") || "All details added";
  }

  function facts(items) {
    return `<div class="card facts">${items.map(([name,value])=>`<div class="between"><span>${name}</span><span>${value}</span></div>`).join("")}</div>`;
  }
  function summary(values,editable=false) {
    const data=`<b>${kcal(values[0])}</b><span>${editable && s.meal.override!=null?"Edited · ":""}kcal ${editable?icon("edit"):""}</span>`;
    return `<div class="summary card wash">${editable?action("calories",data,"calories",'aria-label="Edit meal calories"'):`<div class="calories row">${data}</div>`}
      <dl class="macros">${summaryNames.map((name,i)=>`<div><dt>${name}</dt><dd>${fmt(values[i+1])}</dd></div>`).join("")}</dl></div>`;
  }
  function macros(row) {
    if(!ready(row)) return row.problem==="pending"?`<div class="shimmer"></div>`:"";
    const values=scale(row.food.values,row.amount);
    return `<div class="values"><b>${kcal(values[0])} kcal</b>${summaryNames.map((name,i)=>`<span><em>${name}</em>${fmt(values[i+1]," g")}</span>`).join("")}</div>`;
  }
  function evidence(r) {
    if(!r.food) return r.problem==="pending"?"Checking nutrition…":r.problem==="offline"?"Offline · no saved match":r.problem==="permission"?"Needs a lookup":"No exact match";
    const info=r.food;
    return [info.detail,r.cached?"On this phone":r.fromDb?"Certain":info.source].join(" · ");
  }
  function item(r,i) {
    const show=r.problem==="pending"?"pending":r.problem==="permission"?"permission":r.problem==="estimate"?"estimate":"";
    const type=r.food?.kind;
    return `<li class="item${s.changed===i?" changed":""}" data-line="${i}">
      <div class="row">${action("ingredient:"+i,foodIcon(image(r))+`<span class="grow"><strong>${esc(display(r))}</strong>
        <span class="source-line${type==="product"?" bright":r.cached?" good":""}">${esc(evidence(r))}${type==="product"?icon("right"):""}</span></span>`,"start",`aria-label="Edit ${esc(display(r))}"`)}
        ${fieldWeight(r,i,display(r))}</div><div data-values>${macros(r)}</div>
      ${r.bone?`<div class="source-line">${icon("scales")}${r.pack?r.pack+" g pack · ":""}meat only</div>`:""}
      ${show==="estimate"?`<div class="match"><p>AI estimate · Review before logging.</p>${action("estimate:"+i,"Review estimate","secondary")}</div>`:""}
      ${!show && r.problem?link("options:"+i,"Choose another way","right"):""}
      ${show==="permission"&&s.stage!=="permission"?link("permission:"+i,"Look up product","search"):""}
      ${type==="estimate"&&!r.problem?link("estimate:"+i,"Estimate accepted · Edit","sparkle","amber"):""}
    </li>`;
  }
  function reviewTop() {
    const rows=s.meal.rows;
    if(resolved(rows)) return summary(total(s.meal),true);
    const count=rows.filter(ready).length;
    const checking=rows.some(r=>r.problem==="pending");
    const caption=checking?"Checking the last details":rows.some(missingAmount)?"Check your measurements":"Finish matching your meal";
    return `<div class="pending card">${checking?'<span class="spinner"></span>':icon("help")}
      <div class="grow"><h3>${caption}</h3><p class="tiny">${count} of ${rows.length} ready · We’ll total the meal when all are in.</p></div></div>`;
  }
  function review() {
    const {rows,name,keep}=s.meal;
    const all=resolved(rows);
    const cached=rows.some(r=>r.cached);
    const note=s.change|| (cached?"Found on this phone":rows.some(r=>r.fromDb)?"Found in Certain":"");
    const back=s.reused?"recipes":s.editIndex===null&&s.listed?"backCard":"today";
    const consent=s.stage==="permission";
    return `<div class="dialog-head between"><span class="eyebrow">${icon("sparkle")}Meal details</span>
      ${action(back,icon("close"),"close-card",'aria-label="Close meal details"')}</div>
      <div class="scroll review-scroll${rows.length>=4?" dense":""}">
      <label class="name"><span class="row"><input value="${esc(name||suggested(rows))}" aria-label="Meal name (optional)" data-name maxlength="100">${icon("edit")}</span></label>
      ${consent?permission():`<div data-total>${reviewTop()}</div>`}
      <div class="between section"><span class="${note?"tiny good":"eyebrow"} grow">${esc(note||(rows.length+" ingredient"+(rows.length===1?"":"s")))}</span>
        <span class="row">${s.history.length?link("undo","Undo","undo"):""}${link("appendLabel","Scan label","camera")}${link("append","Add","add")}</span></div>
      <ul class="card items">${rows.map(item).join("")}</ul>
      ${cached&&rows.length<4?`<div class="more">${notice("phone","<strong>Already on this phone</strong><p>Only the portion changed. No new search was needed.</p>",true)}</div>`:""}
      ${s.reused?`<p class="tiny more">Changes here only affect today’s meal.</p>`:""}
      </div>
      ${action("keep",icon("book")+(s.reused?"Save as a new recipe":"Save to Recipes")+"<i></i>","keep",`role="switch" aria-checked="${keep}"`)}
      <div class="dock">${alert}${consent?"":composer()}
        <div class="row">${link("discard","Discard",null,"quiet")}${primary("save","Save","check",!all||!!s.answer.trim())}</div></div>`;
  }
  function detailsDialog() {
    return `<div class="dialog-veil" data-dismiss></div>
      <section class="details-dialog" role="dialog" aria-modal="true" aria-label="Meal details" tabindex="-1">${review()}</section>`;
  }
  function screen() {
    if(s.stage!=="review" && s.stage!=="permission")return views[s.stage]();
    return `<div class="underlay" inert aria-hidden="true">${s.listed?mealCard():today()}</div>${detailsDialog()}`;
  }
  function permission() {
    const pending=s.meal.rows.filter(r=>r.problem==="permission");
    const identities=[...new Map(pending.map(r=>[identity(r),r])).values()];
    const isDal=identities.every(r=>r.kind==="dal");
    return `<div class="card wash consent">
      <h3>${isDal?"Estimate with OpenAI?":"Look up with OpenAI?"}</h3>
      <p class="muted">${isDal?"We’ll ask for an estimate of":"We’ll search the web for"} <strong>${identities.map(r=>esc(display(r))+(r.state==="before"?" (raw)":r.state==="after"?" (cooked)":"")).join(", ")}</strong>.</p>
      <p class="tiny">Only the food name and preparation are shared. Reusable details can be kept even if you discard the meal.</p>
      <div class="choices">${action("decline","No thanks","")}${action("allow","Allow once","",missing(s.meal)?"disabled":"")}</div>
    </div>`;
  }
  function sourceView(estimate=false) {
    const r=s.meal.rows[s.index], food=r.food, values=scale(food.values,r.amount);
    return `${header("review","Review")}<div class="scroll source">
      ${feature(estimate?"Homemade dal":esc(food.name),estimate?"No saved recipe · estimated values":food.detail,estimate?plate("curry"):foodIcon("chicken",true),icon(estimate?"sparkle":"label")+(estimate?"AI estimate":"Sample pack match"))}
      <div class="between section"><span class="eyebrow">Your portion</span>${fieldWeight(r,s.index,"Portion")}</div>
      <div data-portion>${summary(values)}</div>
      ${estimate?`<div class="more">${notice("help","<strong>What we assumed</strong><p>Cooked lentils with a light tadka. Extra oil, ghee or more water can change this estimate.</p>")}</div>`:""}
      <div class="between group"><h3 class="headline">Per 100 ${food.unit}</h3>${link("editFacts","Edit values","edit")}</div>
      ${facts([["Calories",kcal(food.values[0])+" kcal"],...summaryNames.map((n,i)=>[n,fmt(food.values[i+1])])])}
      ${estimate?`<p class="tiny">Not a verified food. Missing vitamins and minerals stay blank.</p>`:
        notice("cloud","<strong>Available next time</strong><p>Kept on this phone. Shared only after review.</p>",true)}
      </div>${dock(primary("accept",estimate?"Use this estimate":"Use this match","check",!valid(r.amount))+
        link(estimate?"rebuild":"wrong",estimate?"Enter the ingredients instead":"Not my product",estimate?"add":"flag","center"))}`;
  }
  function otherOptions() {
    const r=s.meal.rows[s.index], ref=reference(r);
    const offline=r.problem==="offline", wrong=r.problem==="wrong";
    const h=offline?"You’re offline":wrong?"Let’s fix the match":"No exact match";
    return `${header("review","Review")}<div class="scroll">
      ${feature(h,"Keep the rest of the meal as it is.",art(2))}
      <div class="card choice-card wash"><div class="row">${foodIcon(image(r))}<div class="grow"><h3>${esc(display(r))}</h3><p class="tiny">${r.amount} ${r.unit} · ${r.state==="before"?"Raw":r.state==="after"?"Cooked":"Needs details"}</p></div></div></div>
      ${notice(offline?"offline":wrong?"flag":"help",offline?"We can’t check this product online. Use a label now or retry when connected.":wrong?"We’ve set this match aside for review. It won’t be used automatically.":"You can keep logging without an external lookup.")}
      ${group("Choose another way")}
      <div class="stack">${option("photo","camera","Scan nutrition label","Take or choose a photo on this device")}
      ${ref?option("generic","scales","Use generic "+ref.name.toLowerCase(),`${ref.detail} · ${ref.values[0]} kcal / 100 g · not the brand`):""}
      ${option("manual","edit","Enter label manually","Copy the printed nutrition and serving size")}</div>
      ${link("remove","Remove ingredient",null,"center danger more")}</div>
      ${dock(offline?primary("retry","Reconnect & retry","reset"):primary("review","Back to review","next"))}`;
  }

  function scanChooser() {
    return `${header(s.returnTo||"today",s.returnTo==="describe"?"Description":"Nutrition")}<div class="scroll">
      ${feature("Scan food","Choose what’s on your pack.",art(2))}
      <div class="stack">${option("photo","camera","Nutrition label","Photograph the table or choose a photo")}
      ${option("barcode","scan","Barcode","Match a product by its code")}${option("manual","edit","Enter a label","Type the values printed on the pack")}</div>
      ${fine("lock","Only sample images are used in this preview.")}</div>${indicator}`;
  }
  function printed(profile,basis) {
    return `<div class="camera"><div class="sticker">
      <b>Nutrition information</b><p>${esc(profile.name)} · Sample label</p>
      <div class="between"><strong>Typical values</strong><strong>Per ${basis} ${profile.unit}</strong></div>
      ${["Energy",...summaryNames].map((name,i)=>`<div class="between"><span>${name}</span><strong>${fmt(profile.values[i],i?" g":" kcal")}</strong></div>`).join("")}
      </div></div>`;
  }
  function field(name,label,value,opts={}) {
    const type=opts.text?"text":"number";
    const limits=opts.text?'maxlength="100"':`step="any" inputmode="decimal" min="${opts.min??0}" max="${opts.max??100000}"`;
    return `<label class="field${name==="eaten"?" portion":""}">${label}<span class="box"><input type="${type}" name="${name}" ${limits} ${opts.optional?"":"required"}
      placeholder="${esc(opts.placeholder||"")}" value="${esc(value)}">${opts.unit||""}</span></label>`;
  }
  function labelView() {
    const {profile,basis,photo,back,edit}=s.scan;
    const target=s.meal.rows[s.index];
    const heading=edit?"Edit nutrition":photo?"Check the label":"Enter a label";
    return `${header("labelBack",back==="options"?"Options":back==="describe"?"Description":back==="scan"?"Scan":"Review")}
      <div class="scroll photo-form"><h2>${heading}</h2>
      ${photo?`${printed(profile,basis)}<div class="choices">${action("retake",icon("camera")+"Retake","")}${action("choosePhoto",icon("image")+"Choose photo","")}</div>`:""}
      <form id="label" class="stack more">
        ${field("foodName","Food name",profile.name,{text:true,placeholder:"Product on the pack"})}
        <div class="fields">
          ${field("basis","Values per",basis,{min:.1,max:5000})}
          <label class="field">Label unit<span class="box"><select name="unit"><option value="g">grams (g)</option><option value="ml"${profile.unit==="ml"?" selected":""}>millilitres (ml)</option></select></span></label>
          ${["Calories (kcal)","Protein (g)","Carbs (g)","Fat (g)"].map((name,i)=>field("v"+i,name,profile.values[i],{optional:i!==0,placeholder:i?"Unknown":"Required"})).join("")}
        </div>
        ${field("eaten","Your portion",target?.unit===profile.unit?target.amount:"",{placeholder:"How much did you use?",unit:`<span data-unit>${profile.unit}</span>`,min:.1,max:5000})}
      </form></div>${dock(`<button type="submit" form="label" class="primary">${icon("check")}${edit?"Apply values":"Confirm label"}</button>`+fine("lock",photo?"Photo stays on device · Leave unknowns blank":"Private to you · Leave unknowns blank"))}`;
  }
  function photoChoice() {
    return `${header("labelBack",s.scan.back==="options"?"Options":"Back")}<div class="scroll">
      ${feature("Scan a label","Include the serving size and the whole nutrition table.",art(3))}
      ${printed(s.scan.profile,s.scan.basis)}
      <div class="choices">${action("takePhoto",icon("camera")+"Take photo","")}${action("choosePhoto",icon("image")+"Choose photo","")}</div>
      ${fine("lock","Your photo stays on this device.")}
      <div class="divider">Sample labels</div>
      <div class="stack">${option("labelCurd","label","Plain curd","Values per 100 g")}${option("labelOats","label","Rolled oats","Values per 30 g serving")}</div>
      </div>${dock(action("manual","Enter label manually","secondary"))}`;
  }
  function barcode() {
    return `${header("scan","Scan")}<div class="scroll">${feature("Scan a barcode","Centre the barcode inside the frame.",art(2))}
      <div class="camera"><div class="barcode">8 901234 567890</div></div>
      <div class="card meal">${foodIcon("curd")}<span class="grow"><span class="eyebrow">Sample barcode</span><strong>Plain curd</strong><span class="tiny">68 kcal · 3.2 g protein per 100 g</span></span></div>
      ${fine("scan","Illustrative product only")}</div>${dock(primary("useBarcode","Check this product","next")+link("photo","Scan the nutrition label instead","camera","center"))}`;
  }
  function detail() {
    const r=s.meal.rows[s.index],food=r.food;
    const state=requiresState(r);
    return `${header("review","Review")}<div class="scroll">
      <div class="feature"><div class="grow"><span class="eyebrow">${icon("label")}${esc(food.source)}</span><h2>${esc(food.name)}</h2><p class="muted">${esc(food.detail)}${food.fdc?" · "+food.fdc:""}</p></div>${foodIcon(food.image)}</div>
      ${state&&!r.brand?`<div class="card question"><h3>When did you weigh it?</h3><div class="choices">
      ${["before","after"].map(v=>action("switch:"+v,title(v)+" cooking","choice",`aria-pressed="${r.state===v}"`)).join("")}</div></div>`:""}
      ${r.bone?`<div class="more">${notice("scales",`${r.pack} g bone-in pack. Use only the meat weight.`)}</div>`:""}
      <div class="between section"><span class="eyebrow">${r.bone?"Edible weight":"Your portion"}</span>${fieldWeight(r,s.index,"Portion")}</div>
      <div data-portion>${summary(scale(food.values,r.amount))}</div>
      <div class="between group"><h3 class="headline">Per 100 ${food.unit}</h3>${link("editFacts","Edit values","edit")}</div>
      ${facts([["Calories",kcal(food.values[0])+" kcal"],...summaryNames.map((n,i)=>[n,fmt(food.values[i+1])]),
        ...(food.extras||[]).map((v,i)=>[["Fibre","Sodium","Calcium","Iron"][i],fmt(v,i?" mg":" g")])])}
      <div class="stack">${option("photo","camera","Scan label instead")}${option("manual","edit","Enter label instead")}</div>
      ${link("remove","Remove ingredient",null,"center danger more")}</div>${dock(primary("review","Back to meal","next"))}`;
  }
  function addition() {
    return `${header(s.returnTo,s.returnTo==="describe"?"Description":"Review")}<div class="scroll">
      ${feature("Add ingredient","Enter one or more weighed ingredients.",art(2))}
      <form id="addition">${field("name","Ingredient and weight","",{text:true,placeholder:"e.g. 50 g onion"})}</form>
      <div class="divider">Or use a package</div><div class="stack">${option("photo","camera","Scan nutrition label")}${option("manual","edit","Enter label manually")}</div>
      </div>${dock(`<button form="addition" class="primary">Add to meal ${icon("next")}</button>`)}`;
  }
  function calorieEdit() {
    const computed=total({...s.meal,override:null})[0];
    return `${header("review","Review")}<div class="scroll">${feature("Meal calories","Only the meal total changes. Macros still come from each ingredient.",art(3))}
      <form id="calories">${field("kcal","Total calories",s.meal.override??Math.round(computed),{unit:"kcal"})}</form>
      <p class="details">Changing an ingredient will recalculate the total.</p>
      ${link("calculated",`Use calculated ${kcal(computed)} kcal`,"reset")}</div>${dock('<button form="calories" class="primary">Apply calories</button>')}`;
  }
  function discard() {
    const retained=s.meal.rows.find(r=>r.food?.kind==="product" || r.problem==="pending");
    return `${header("review","Review")}<div class="scroll"><div class="centered">
      ${art(0)}<h2>Discard this meal?</h2>
      <p class="sub">Nothing will be added to your diary or recipes.${s.editIndex!==null?" Your original meal stays as it was.":""}</p></div>
      ${retained?notice("cloud","<strong>Keep the food, not the meal</strong><p>Reusable product details can still be found next time. Your portions won’t be saved.</p>",true):""}
      </div>${dock(primary("confirmDiscard","Discard meal")+link("review","Keep editing",null,"center"))}`;
  }
  function discarded() {
    return `${status}<div class="scroll"><div class="centered">
      <div class="big-badge">${icon("check")}</div><h2>Meal discarded</h2>
      <p class="sub">Your diary hasn’t changed.</p></div>
      ${s.cache.size?`${group("Available next time")}<div class="stack">${[...s.cache.values()].map(f=>`<div class="card meal">${foodIcon(f.image)}<span class="grow"><strong>${esc(f.name)}</strong><span class="tiny">${esc(f.source)} · ${kcal(f.values[0])} kcal / 100 ${f.unit}</span></span>${icon("phone")}</div>`).join("")}</div>
        <p class="details">A lookup is not a meal. A new weight uses the same food details.</p>`:
        s.jobs.size?notice("time","An existing search can finish without adding anything to the diary."):""}</div>
      ${dock((s.repeat?primary("repeat","Try a new portion","reset"):"")+link("today","Back to Nutrition",null,"center"))}`;
  }

  const views = {today,recipes,describe:mealCard,clarify:mealCard,source:sourceView,estimate:()=>sourceView(true),
    options:otherOptions,scan:scanChooser,barcode,photo:photoChoice,label:labelView,detail,addition,calories:calorieEdit,discard,discarded};
  function askFields() {
    for(const row of s.meal.rows) row.ask=questions(row);
    s.listed=true;
  }
  function seed(i) {
    clearTimeout(voiceTimer);
    s=initial();
    s.scene=i;
    if(i===0) return;
    if(i===1) { s.stage="describe";return; }
    if(i===2||i===4||i===8) {
      s.stage="clarify";
      s.text=samples[i===2?0:i===4?1:2][1];
      s.meal=makeMeal(s.text);
      askFields();
      s.note="On-device questions only. No database or internet activity.";
      return;
    }
    if(i===10) {
      s.stage="label";
      s.scan={profile:copy(labelOats),basis:30,photo:true,back:"scan"};
      s.index=-1;
      s.note="Sample label · compare the serving column before confirming.";
      return;
    }
    s.text=i===3?riceText:i===11?samples[3][1]:chickenText;
    s.meal=localMeal(s.text);
    s.meal.keep=true;
    askFields();
    s.stage="review";
    s.local=s.meal.rows.length;
    s.note="All foods matched locally. No external request.";
    if(i===3) return;
    const row=s.meal.rows[0];
    delete row.food;
    if(i===9) {
      s.mode="Offline";s.stage="options";row.problem="offline";
      s.note="No network. The other three ingredients are available locally.";
      return;
    }
    s.db=1;
    if(i===5) {
      s.stage="permission";row.problem="permission";
      s.note="One product missing from Certain. Waiting for your permission.";
      return;
    }
    s.cloud=1;
    s.note="Sample search complete. Product cached before saving a meal.";
    if(i===6) {
      row.problem="pending";
      s.note="One search in progress. Known amounts are still editable.";
      return;
    }
    if(i===11) {
      s.stage="estimate";row.food=copy(dal);row.problem="estimate";
      s.note="An estimate is not a verified label. It needs your approval.";
      return;
    }
    row.food=copy(product);
    s.cache.set(identity(row),copy(row.food));
    if(i===7) s.stage="source";
    if(i===13||i===14) {
      commitMeal();
      s.stage=i===13?"today":"recipes";
    }
    if(i===15) {
      row.cached=true;
      row.amount=150; s.meal.keep=false;
      s.text=chickenText.replace("200 g","150 g");
      s.db=s.cloud=0; s.note="Same product, new weight. No server or AI request.";
    }
  }
  const screenTitle = n => String(n+1).padStart(2,"0")+" · "+scenes[n][0];
  const screenSelect = ()=>`<select data-jump aria-label="Preview screen">${scenes.map(([name],i)=>`<option value="${i}"${i===s.scene?" selected":""}>${screenTitle(i)}</option>`).join("")}</select>`;
  function showBoard(index) {
    live=false;
    chapter=index;
    document.body.classList.remove("try","compact");
    $("#live").hidden=true;$("#demo").replaceChildren();
    $("#gallery").hidden=false;$(".rail").hidden=false;
    $("#mode").innerHTML=icon("play")+"Try the flow";
    $(".chapters").innerHTML=chapters.map((name,i)=>action("chapter:"+i,`<b>0${i+1}</b>${name}`,"",`aria-pressed="${i===chapter}"`)).join("");
    const html=[];
    for(let i=index*4;i<index*4+4;i++) {
      seed(i);
      const label=scenes[i][0];
      const caption=`<span class="row"><b>${String(i+1).padStart(2,"0")}</b>${label}</span>${icon("expand")}`;
      const overlay=action("scene:"+i,"","preview",`aria-label="Try ${label}" tabindex="-1"`);
      html.push(`<section class="panel" aria-label="${label}">${action("scene:"+i,caption,"caption")}
        ${frame(screen(),overlay)}</section>`);
    }
    $("#gallery").innerHTML=html.join("");
    fit();
    $$("#gallery .expanded").forEach(sheet=>scrollCard(sheet,".collected",false));
    window.scrollTo(0,0);
  }
  function playback(index) {
    live=true;
    chapter=Math.floor(index/4);
    seed(index);
    document.body.classList.add("try");
    $("#gallery").hidden=true;$("#gallery").replaceChildren();$("#demo").replaceChildren();
    $(".rail").hidden=true;$("#live").hidden=false;
    $("#mode").innerHTML=icon("board")+"All screens";
    if(index===6) startJob([s.meal.rows[0]],"external");
    render();
    window.scrollTo(0,0);
  }
  const modes=["Online","Offline","No result"];
  function panel() {
    const scene=({
      discard:["Discard a meal","Discard this draft or keep editing. Product discovery is separate from the diary."],
      discarded:["No meal logged","Try a new sample portion of the product to see the local match. This demo remembers discoveries only until reset or reload."],
      detail:["Check an ingredient","Review the measured portion and its reference, or use the values from your own label."],
      addition:["Add an ingredient","Enter a weighed food or scan a sample label. Your draft stays intact."],
      calories:["Adjust total calories","Set your own total. The original nutrition per ingredient stays visible."],
      photo:["Choose a sample photo","Try a per-100 g label or a per-serving label. No real camera is opened."],
      scan:["Scan food","Try a mock barcode or read a sample nutrition label."],
      barcode:["Match a barcode","The demo barcode opens a sample product. No actual barcode lookup is made."],
    })[s.stage]||scenes[s.scene];
    $("aside").innerHTML=`<div class="eyebrow" style="color:#9c4619">Interactive preview · ${String(s.scene+1).padStart(2,"0")} / ${scenes.length}</div>
      <h2>${scene[0]}</h2><p>${scene[1]}</p>
      <section><h3>Jump to a screen</h3></section>
      <div class="jump">${action("prev",icon("back"),"",'aria-label="Previous screen"')}${screenSelect()}${action("nextScene",icon("right"),"",'aria-label="Next screen"')}</div>
      <section><h3>Sample description</h3><select class="sample-select" aria-label="Try a sample meal">
        <option value="">Choose a sample</option>${samples.map(([name],i)=>`<option value="${i}">${name}</option>`).join("")}</select></section>
      <section><h3>Simulate a lookup</h3><div class="aside-modes">${modes.map((name,i)=>action("mode:"+i,name,"",`aria-pressed="${s.mode===name}"`)).join("")}</div>
      <dl class="trace">${[["On phone",s.local],["Certain",s.db],["External AI",s.cloud]].map(([label,count])=>`<div><dt><small>${label}</small></dt><dd><b>${count}</b></dd></div>`).join("")}</dl>
      <p class="log">${esc(s.note)}</p></section>`;
    $(".mobile-nav").innerHTML=screenSelect()+`<select aria-label="Theme" id="theme">${Object.keys(themes).map(n=>`<option${n===currentTheme?" selected":""}>${n}</option>`).join("")}</select>`;
  }
  function fit() {
    const w=innerWidth,h=innerHeight,v=window.visualViewport;
    const cols=live||w<=580?1:w<=1170?2:4;
    const available=live?(w<=760?w-28:w-Math.min(358,w*.43)-80):Math.min(1720,w*.95,cols===2?840:1720);
    const widthScale=(available-(cols-1)*Math.min(w*.017,32))/(402*cols);
    const heightScale=live?(h-(w<=760?202:h<=900?133:150))/824:(h-(h<=900?191:231))/824;
    const size=Math.min(1,widthScale,w<=1170&&!live?1:Math.max(.66,heightScale));
    document.body.style.setProperty("--scale",String(size));
    document.body.style.setProperty("--top",`${v?.offsetTop||0}px`);
    document.body.style.setProperty("--view",`${v?.height||h}px`);
    document.body.classList.toggle("compact",live&&w<=580&&(v?.height||h)<540&&document.activeElement.matches("input,textarea,select"));
  }
  function render(holdScroll=false) {
    if(!live) return;
    const scroll=holdScroll?activeScroll()?.scrollTop||0:0;
    const phone=$("#demo .phone");
    const dialog=phone?.querySelector(".details-dialog");
    const details=s.stage==="review"||s.stage==="permission";
    if(details && dialog) {
      dialog.innerHTML=review();
      $(".review-scroll",dialog).scrollTop=scroll;
    }else if(details && phone?.querySelector(".entry-card") && s.listed) {
      const underlay=document.createElement("div");
      underlay.className="underlay";
      underlay.inert=true;
      underlay.setAttribute("aria-hidden","true");
      underlay.append(...phone.children);
      phone.append(underlay);
      phone.insertAdjacentHTML("beforeend",detailsDialog());
    }else{
      $("#demo").innerHTML=frame(screen());
      const sheet=$("#demo .entry-card");
      if(sheet && s.listed)scrollCard(sheet,".collected",false);
      else if(sheet && !details)sheet.classList.add("arriving");
      const diary=$("#demo .diary");
      if(diary)diary.scrollTop=s.diaryScroll||0;
      if(scroll && activeScroll())activeScroll().scrollTop=scroll;
    }
    if(details && !dialog) {
      $("#demo .details-dialog").classList.add("arriving");
      $("#demo .details-dialog").focus({preventScroll:true});
    }
    panel();fit();
    $("#announcement").textContent=details?"Meal details":$("#demo .entry-card h2")?.innerText||$("#demo h2")?.innerText||scenes[s.scene][0];
  }
  function activeScroll() {
    return $("#demo .details-dialog .scroll") || $("#demo .card-scroll") || $("#demo .scroll");
  }
  function scrollCard(sheet,selector,smooth=true) {
    const area=$(".card-scroll",sheet);
    const target=$(selector,sheet);
    const top=selector===".description"?0:target.offsetTop-(target.matches(".question")?14:0);
    area.scrollTo({top,behavior:smooth&&!matchMedia("(prefers-reduced-motion: reduce)").matches?"smooth":"instant"});
  }
  function go(stage,scene) {
    clearTimeout(voiceTimer);
    s.voice=false; s.answer=""; s.stage=stage;
    if(scene!==undefined) s.scene=scene;
    render();
  }
  function error(message) {
    const el=$("#demo .details-dialog .error")||$("#demo .collected:not([hidden]) .error")||$("#demo .error");
    if(el) el.textContent=message;
    if(message && s.stage==="clarify" && el) {
      const card=$("#demo .entry-card");
      $("[data-reply]",card).focus({preventScroll:true});
      scrollCard(card,".collected .error");
    }
    $("#announcement").textContent=message;
  }
  const at = () => s.meal.rows[s.index];
  function start(text) {
    const {cache,personal,entries,recipes,slot,mode,jobs,rejected,last}=s;
    const diaryScroll=$("#demo .diary")?.scrollTop||0;
    s={...initial(),cache,personal,entries,recipes,slot,mode,jobs,rejected,last,text,diaryScroll};
    go("describe",1);
  }
  function remember(change,index=-1) {
    if(s.meal.rows.length) s.history.push(copy(s.meal));
    s.changed=index;s.change=change;
    s.meal.override=null;
  }
  function describeError(message) {
    const card=$("#demo .entry-card");
    $(".entry-error",card).textContent=message;
    $(".note",card).toggleAttribute("data-invalid",true);
    $("textarea",card).focus({preventScroll:true});
    scrollCard(card,".description");
  }
  function readText() {
    if(!s.text.trim())return describeError("Describe a meal first.");
    const meal=makeMeal(s.text);
    if(!meal.rows.length||meal.rows.length>40||meal.rows.some(r=>!r.raw))return describeError("Give each weight a food name. Use up to 40 ingredients.");
    s.meal=meal;s.meal.keep=meal.rows.length>1;s.history=[];
    s.local=s.db=s.cloud=0;
    s.changed=-1;s.change="";s.reused=false;s.editIndex=null;
    return true;
  }
  function showCollected() {
    askFields();
    s.stage="clarify";s.answer="";s.attempted=false;
    s.scene=s.meal.rows.some(r=>r.bone)?8:s.meal.rows.some(r=>r.ask.includes("cut"))?4:2;
    s.note=missing(s.meal)?"Answer the highlighted questions before any food lookup.":"Ready. Log meal opens the details dialog.";
    const sheet=$("#demo .phone > .entry-card");
    if(!sheet)return render();
    const section=$(".collected",sheet);
    section.hidden=false;section.innerHTML=collected();
    sheet.classList.add("expanded");
    scrollCard(sheet,".collected");
    panel();
    $("#announcement").textContent=$(".collect-status",sheet).textContent;
  }
  function updateQuestions() {
    const card=$("#demo .entry-card");
    const status=$(".collect-status",card);
    const first=s.meal.rows.findIndex(r=>questions(r).length);
    const invalid=s.attempted&&first!==-1;
    const issue=invalid?questions(s.meal.rows[first])[0]:null;
    const question=invalid?({cut:"Choose the cut",state:"Choose when you weighed it",amount:weightIssue(s.meal.rows[first]),type:"Choose an oil"})[issue]:"";
    status.classList.toggle("retry",invalid);
    status.innerHTML=invalid?`${icon("help")}${esc(display(s.meal.rows[first]))}: ${question.toLowerCase()}`:progress();
    $$(".question",card).forEach((el,i)=>{
      const row=s.meal.rows[i];
      el.toggleAttribute("data-missing",questions(row).length>0);
      el.toggleAttribute("data-invalid",invalid&&i===first);
      $(".field-error",el).textContent=weightIssue(row);
      $(".grams input",el).setAttribute("aria-invalid",String(missingAmount(row)));
    });
    s.note=first<0?"All details are in. Tap Log meal to review.":"Waiting for the remaining details. No new lookup.";
    if($("aside .log"))$("aside .log").textContent=s.note;
    return issue;
  }
  function jumpToMissing() {
    s.attempted=true;
    const card=$("#demo .entry-card");
    const issue=updateQuestions();
    const problem=$(".question[data-invalid]",card);
    const target=$(issue==="amount"?"input":`[data-issue="${issue}"] button`,problem);
    problem.classList.remove("flash");
    target.focus({preventScroll:true});
    scrollCard(card,"[data-invalid].question");
    requestAnimationFrame(()=>problem.classList.add("flash"));
    $("#announcement").textContent=$(".collect-status",card).textContent;
  }
  function logMeal() {
    if(s.voice)return;
    if(!s.listed) {
      if(readText())showCollected();
      return;
    }
    if(s.answer.trim()&&!reply(s.answer))return;
    if(missing(s.meal))return jumpToMissing();
    resolve(true);
  }
  function dismissDetails() {
    const phone=$("#demo .phone");
    const background=$(":scope > .underlay",phone);
    if(!s.listed||!background)return go(s.reused?"recipes":"today",s.reused?14:0);
    const card=$(".entry-card",background);
    const pos=$(".card-scroll",card).scrollTop;
    phone.replaceChildren(...background.children);
    s.stage="clarify";s.scene=2;s.answer="";s.attempted=false;
    for(const row of s.meal.rows)row.ask??=questions(row);
    $(".collected",card).innerHTML=collected();
    $(".card-scroll",card).scrollTop=pos;
    $("[data-act=check]",card).focus({preventScroll:true});
    updateQuestions();panel();fit();
  }
  function preflight() {
    s.answer="";
    if(missing(s.meal))return showCollected();
    resolve();
  }
  function resolve(fromCard=false){
    if(missing(s.meal)) return preflight();
    const misses=new Map();
    for(const r of s.meal.rows) {
      if(r.food || r.problem==="pending") continue;
      s.local++;
      const id=identity(r);
      const cached=s.personal.get(id)||s.cache.get(id);
      const food=cached || (!r.brand && localKey(r)!=="rajma:after"?reference(r):null);
      if(food){
        r.food=copy(food);r.cached=!!cached;
        r.problem=food.kind==="estimate"?"estimate":"";
      }else if(s.jobs.has(id))r.problem="pending";
      else if(s.rejected.has(id))r.problem="wrong";
      else if(s.mode==="Offline")r.problem="offline";
      else { misses.set(id,r); r.problem=localKey(r)==="rajma:after"&&r.unit==="g"?"pending":"permission"; }
    }
    if(misses.size) {
      s.db++;
      const known=[...misses.values()].filter(r=>r.problem==="pending");
      if(known.length) startJob(known,"database");
      s.note=`One Certain request for ${misses.size} unique ${misses.size===1?"food":"foods"}. No external search yet.`;
    }else s.note=s.meal.rows.some(r=>r.cached)?"Reused a previous match from this phone. No repeat lookup.":"No new server lookup.";
    if(fromCard && s.meal.rows.some(r=>r.problem && !["permission","pending"].includes(r.problem))) {
      return go("review",3);
    }
    nextRow();
  }
  function nextRow() {
    const rows=s.meal.rows;
    const i=rows.findIndex(r=>r.problem&&r.problem!=="pending");
    if(i!==-1) {
      s.index=i;
      if(rows[i].problem==="permission")return go("permission",5);
      if(rows[i].problem==="estimate")return go("estimate",11);
      return go("options",9);
    }
    go("review",rows.some(r=>r.problem==="pending")?6:rows.some(r=>r.cached)?15:rows.some(r=>r.food?.kind==="product")?12:3);
  }
  function startJob(batch,kind) {
    const cache=s.cache, jobs=s.jobs, blocked=s.rejected;
    const work=new Map(batch.map(r=>[identity(r),copy(r)]).filter(([id])=>!jobs.has(id)));
    if(!work.size) return;
    const fail=s.mode==="No result";
    for(const id of work.keys())jobs.set(id,kind);
    setTimeout(()=>{
      const active=live&&s.cache===cache;
      const focused=active&&document.activeElement.closest("#demo")&&document.activeElement.matches("textarea,input")?document.activeElement:null;
      let changed=false;
      for(const [id,r] of work) {
        jobs.delete(id);
        const data=kind==="database"?reference(r):
          r.brand==="Licious"&&localKey(r)==="chicken:breast:before"&&r.unit==="g"?product:
          r.kind==="dal"&&r.unit==="g"?dal:null;
        const result=fail||blocked.has(id)?null:data;
        if(result)cache.set(id,copy(result));
        if(!active) continue;
        for(const row of s.meal.rows.filter(x=>x.problem==="pending"&&identity(x)===id)) {
          if(result) {
            row.food=copy(result);row.fromDb=kind==="database";
            row.problem=result.kind==="estimate"?"estimate":"";
          }else row.problem="absent";
          changed=true;
        }
      }
      if(!active) return;
      s.note=kind==="database"?"Shared catalogue checked. No external provider.":"Lookup finished. Only reusable profiles are cached, not the meal.";
      if(s.stage==="discarded") return render();
      if(!changed||s.stage!=="review") return panel();
      if(focused) {
        const list=$("#demo .details-dialog .items");
        s.meal.rows.forEach((r,i)=>{
          const el=list.children[i];
          if(!el.querySelector(".shimmer"))return;
          if(el.contains(focused)) {
            $(".source-line",el).textContent=evidence(r);
            $("[data-values]",el).innerHTML=macros(r);
            focused.addEventListener("blur",()=>{if(s.stage==="review"&&focused.isConnected) render(true);},{once:true});
          } else el.outerHTML=item(r,i);
        });
        syncReview();panel();return;
      }
      if(s.answer) return render(true);
      nextRow();
    },kind==="database"?360:2400);
  }
  function commitMeal() {
    const meal={...copy(s.meal),slot:s.slot,name:s.meal.name.trim()||suggested(s.meal.rows)};
    for(const r of meal.rows) if(r.food.kind==="label"||r.food.kind==="personal") s.personal.set(identity(r),copy(r.food));
    const index=s.editIndex??s.entries.length;
    s.entries[index]=meal;
    if(meal.keep)s.recipes.unshift(copy(meal));
    s.last={slot:s.slot,index,recipe:meal.keep?0:null,kcal:total(meal)[0]};
    s.view="Meals";s.editIndex=null;
    s.note=meal.keep?"One diary entry and a private recipe. No public product was added.":"One diary entry. The recipe list is unchanged.";
  }

  function reply(text) {
    const next=copy(s.meal);
    const clarifying=s.stage==="clarify";
    if(!text.trim()) return;
    const segments=clauses(text.replace(/^(?:actually|please),?\s+/i,""));
    if(!segments.length) return error("Name the food and weight or use the fields above.");
    let changed=-1;
    for(const phrase of segments) {
      const kind=family(phrase);
      const {amount,unit}=weights(phrase);
      const state=preparation(phrase);
      const cut=/breast/i.test(phrase)?"breast":/thigh/i.test(phrase)?"thigh":/curry cut/i.test(phrase)?"curry":"";
      let targets=next.rows.filter(r=>r.kind===kind || kind==="oil"&&["mustard","olive"].includes(r.kind) ||
        r.bone&&/\bmeat\b/i.test(phrase) || r.kind==="oil"&&["olive","mustard"].includes(kind));
      if(kind==="other"){
        targets=next.rows.filter(r=>cut?r.kind==="chicken"&&!r.cut:state?requiresState(r)&&!r.state:
          /\bmeat\b/i.test(phrase)?r.bone:valid(amount)&&missingAmount(r));
      }
      if(!clarifying && /^add\b/i.test(phrase)) {
        if(next.rows.length===40)return error("This meal already has 40 ingredients.");
        next.rows.push(makeRow(phrase));changed=next.rows.length-1; continue;
      }
      if(targets.length!==1) return error("Tap the ingredient to clarify, or name it with the weight.");
      const r=targets[0];
      changed=next.rows.indexOf(r);
      if(!clarifying && /^(?:remove|delete|drop)\s/i.test(phrase)) {
        if(next.rows.length===1)return error("Keep one ingredient or discard the meal.");
        next.rows.splice(changed,1);changed=-1;continue;
      }
      if(state&&requiresState(r))pick(r,"state",state);
      if(cut&&r.kind==="chicken")pick(r,"cut",cut);
      if(r.kind==="oil"&&["olive","mustard"].includes(kind))pick(r,"kind",kind);
      if(valid(amount)) {
        if(unit!==r.unit) return error(`Use ${r.unit} for ${display(r)}.`);
        const relative=/\b(less|reduce by)\b/i.test(phrase)?-1:/\b(more|extra|increase by)\b/i.test(phrase)?1:0;
        if(relative && !valid(r.amount)) return error("Enter the actual amount first.");
        r.amount=relative?num(+r.amount+amount*relative):amount;
        if(missingAmount(r)) return error(r.bone?"Meat weight must be positive and no more than the pack.":"Check the weight.");
      } else if(!state && !cut && !["olive","mustard"].includes(kind)) return error("Include a weight like 30 g or choose a preparation.");
    }
    if(!clarifying) remember("Change applied",changed);
    next.override=null;s.meal=next;
    if(clarifying){
      s.answer="";
      const card=$("#demo .entry-card");
      $(".collected",card).innerHTML=collected();
      updateQuestions();
      scrollCard(card,".collected");
      return true;
    }
    preflight();
  }
  function voice(change=false) {
    if(s.voice){clearTimeout(voiceTimer);s.voice=false;return render(true);}
    const initialStage=s.stage;
    s.voice=true;
    const text=change?(initialStage==="clarify"?sampleAnswer():s.meal.rows.some(r=>r.kind==="rice")?"Rice to 150 g":`Change ${display(s.meal.rows[0])} to 80 g`):s.text.trim()||samples[0][1];
    const root=$("#demo .details-dialog")||$("#demo .entry-card");
    const input=change?$("[data-reply]",root):$(".note textarea",root);
    const button=change?$("[data-act=replyMic]",root):$("[data-act=voice]",root);
    button.innerHTML=icon("stop")+(change?"":"Done");
    input.closest(".note,.composer").classList.add("listening");
    input.value="";input.placeholder="Listening to sample…";
    const parts=text.split(" ");
    let pos=0;
    function step(){
      if(!s.voice || s.stage!==initialStage) return;
      input.value=parts.slice(0,++pos).join(" ");
      if(pos<parts.length)voiceTimer=setTimeout(step,105);
      else {
        s.voice=false;
        if(change) {
          input.value=text;s.answer=text;
          button.innerHTML=icon("mic");input.closest(".composer").classList.remove("listening");
          reply(text);
        } else {
          button.innerHTML=icon("mic")+"Dictate";
          input.closest(".note").classList.remove("listening");
          input.dispatchEvent(new Event("input",{bubbles:true}));
        }
      }
    }
    voiceTimer=setTimeout(step,350);
  }
  function syncReview() {
    const placeholder=$("#demo [data-total]");
    if(placeholder)placeholder.innerHTML=reviewTop();
    const allow=$("#demo [data-act=allow]");
    if(allow)allow.disabled=!!missing(s.meal);
    const save=$("#demo [data-act=save]");
    if(save) {
      save.disabled=!resolved(s.meal.rows)||!!s.answer.trim();
    }
  }
  function replaceFood(food,amount) {
    const prev=at();
    if(!prev&&s.meal.rows.length>=40)return error("Use up to 40 ingredients per meal.");
    remember(prev?"Match updated":"Ingredient added",prev?s.index:s.meal.rows.length);
    const newRow=prev && (food.kind!=="label"||display(prev).toLowerCase()===food.name.toLowerCase())?prev:{kind:"other",brand:"",cut:"",raw:food.name,state:"",unit:food.unit};
    Object.assign(newRow,{amount,food,unit:food.unit,cached:false,problem:""});
    if(prev)s.meal.rows[s.index]=newRow; else s.meal.rows.push(newRow);
    if(!prev&&!s.meal.name)s.meal.keep=s.meal.rows.length>1;
    const back=s.scan?.back;
    s.scan=null;
    if(back==="describe"||back==="clarify"||back==="scan"||back==="barcode"){
      if(!prev) s.text=[s.text.trim(),`${amount} ${food.unit} ${food.name}`].filter(Boolean).join(", ");
      return showCollected();
    }
    nextRow();
  }
  function openAdd(where,back) {
    if(s.meal.rows.length>=40)return error("Use up to 40 ingredients per meal.");
    s.index=-1; s.returnTo=back;
    if(where==="addition")go("addition");
    else openLabel(where,back);
  }
  function openLabel(where,back) {
    const row=at();
    const edit=where==="editFacts";
    const photo=where==="photo";
    let profile=copy(labelSample);
    if(edit) profile=copy(row.food);
    else if(photo&&row?.brand==="Licious"&&localKey(row)==="chicken:breast:before")profile=copy(product);
    else if(!photo)profile={name:row?display(row):"",image:row?image(row):"label",values:["","","",""],unit:row?.unit||"g"};
    s.scan={profile,photo,edit,basis:100,back};
    go(photo?"photo":"label",10);
  }
  function append(text) {
    const lines=clauses(text).map(makeRow);
    if(!lines.length || lines.some(r=>!r.raw))return error("Include an ingredient name.");
    if(s.meal.rows.length+lines.length>40)return error("Use up to 40 ingredients per meal.");
    remember("Ingredient added",s.meal.rows.length);
    s.meal.rows.push(...lines);preflight();
  }
  function editFacts(form) {
    const d=new FormData(form),name=String(d.get("foodName")).trim(),basis=+d.get("basis"),unit=d.get("unit");
    const values=[0,1,2,3].map(i=>d.get("v"+i)===""?null:+d.get("v"+i));
    const amount=+d.get("eaten");
    if(!name || !valid(basis) || !valid(amount) || values[0]===null) return error("Check the food name, label quantity, calories and portion.");
    if(at()?.bone && (unit!=="g"||amount>at().pack)) return error("Enter edible grams within the pack weight.");
    const {edit,profile}=s.scan;
    const food={name,values:values.map(v=>v==null?null:v*100/basis),image:profile.image,kind:edit?"personal":"label",
      detail:edit?"Edited values":"Package values",source:edit?"Your edit":"Your label",unit};
    replaceFood(food,amount);
  }
  function ingredient(i) {
    s.index=i;const r=at();
    if(r.problem==="pending") {
      s.note="The lookup is in progress. You can still change this portion or discard the draft.";
      return panel();
    }
    if(r.problem==="permission") return go("permission",5);
    if(r.food?.kind==="estimate")return go("estimate",11);
    if(r.food?.kind==="product")return go("source",7);
    if(!r.food)return go("options",9);
    go("detail");
  }
  function weight(input) {
    const i=+input.dataset.weight, row=s.meal.rows[i];
    if(s.stage!=="clarify" && !input.dataset.edited) {
      remember("Weight updated",i);input.dataset.edited="1";
      const tag=$("#demo .section>span.grow");
      if(tag) {tag.textContent=s.change;tag.className="tiny grow good";}
      const tools=$("#demo .section .row");
      if(tools && !tools.querySelector("[data-act=undo]")) tools.insertAdjacentHTML("afterbegin",link("undo","Undo","undo"));
    }
    row.amount=input.value===""?"":+input.value;
    input.closest(".grams").classList.toggle("missing",missingAmount(row));
    if(s.stage==="clarify") {
      s.meal.override=null;
      return updateQuestions();
    }
    const detail=$("#demo [data-portion]");
    if(detail) {
      detail.innerHTML=missingAmount(row)?"":summary(scale(row.food.values,row.amount));
      const confirm=$("#demo [data-act=accept]");if(confirm)confirm.disabled=missingAmount(row);
    }
    const line=input.closest("[data-line]");
    if(line) {
      $("[data-values]",line).innerHTML=macros(row);
      line.classList.toggle("changed",!missingAmount(row));
    }
    syncReview();
    if(missingAmount(row))error(`${display(row)}: ${weightIssue(row).toLowerCase()}`);
  }
  function resetDraft() {
    s.meal=makeMeal("");s.history=[];s.editIndex=null;s.reused=false;s.changed=-1;s.change="";s.listed=false;s.attempted=false;s.index=-1;
  }
  function checkSelection(i,key,val){
    pick(s.meal.rows[i],key,val);
    s.meal.override=null;
    const list=$("#demo .entry-card .ingredients");
    list.children[i].outerHTML=questionRow(s.meal.rows[i],i);
    $(`[data-act="choose:${i}:${key}:${val}"]`,list)?.focus({preventScroll:true});
    updateQuestions();
  }
  function useExisting(which,i) {
    const recipe=which==="use";
    resetDraft();
    const saved=(recipe?s.recipes:s.entries)[i];
    s.meal=copy(saved);s.meal.keep=false;
    s.reused=recipe; s.editIndex=recipe?null:i;
    if(!recipe)s.slot=saved.slot;
    s.note=recipe?"A copy for today. Original recipe untouched.":"Editing an existing diary entry.";
    go("review",12);
  }
  function onAction(value){
    const [id,arg,key,val]=value.split(":");
    const i=Number(arg);
    switch(id) {
      case "chapter":return showBoard(i);
      case "scene":return playback(i);
      case "prev":return playback((s.scene+scenes.length-1)%scenes.length);
      case "nextScene":return playback((s.scene+1)%scenes.length);
      case "mode":
        s.mode=modes[i];s.note="Next new lookup: "+s.mode.toLowerCase()+".";
        return panel();
      case "today":return go("today",s.last?13:0);
      case "view":s.view=arg;return render();
      case "dismiss":s.last=null;return render(true);
      case "entry":case "use":return useExisting(id,i);
      case "recipes":return go("recipes",14);
      case "log":return start(s.last?"":s.text);
      case "describe":return go(s.listed?"clarify":"describe",s.listed?2:1);
      case "backCard":return dismissDetails();
      case "editText":{
        const sheet=$("#demo .entry-card");
        $("textarea",sheet).focus({preventScroll:true});
        scrollCard(sheet,".description");
        return;
      }
      case "voice":return voice();
      case "replyMic":return voice(true);
      case "check":return logMeal();
      case "choose":return checkSelection(i,key,val);
      case "allow":{
        if(missing(s.meal))return error("Complete the measurements before looking up nutrition.");
        const batch=s.meal.rows.filter(r=>r.problem==="permission");
        if(s.mode==="Offline") {for(const row of batch)row.problem="offline";return nextRow();}
        for(const row of batch)row.problem="pending";
        s.cloud+=new Set(batch.map(identity)).size;
        s.note="Only the unresolved food details are included in this simulated request.";
        startJob(batch,"external");return nextRow();
      }
      case "decline":
        for(const row of s.meal.rows)if(row.problem==="permission")row.problem="declined";
        s.note="Permission declined. No external AI request.";
        return nextRow();
      case "permission":s.index=i;return go("permission",5);
      case "options":s.index=i;return go("options",9);
      case "retry":s.mode="Online";for(const r of s.meal.rows)if(r.problem==="offline")r.problem="";return resolve();
      case "generic":{
        const food=reference(at());
        if(food) { food.source="Generic";return replaceFood(food,at().amount); }
        return error("No compatible reference. Use the label instead.");
      }
      case "wrong":{
        const code=identity(at());
        s.rejected.add(code);s.cache.delete(code);
        for(const r of s.meal.rows)if(identity(r)===code){delete r.food;r.problem="wrong";r.cached=false;}
        s.history=[]; s.note="Wrong product flagged. Previous association removed.";return go("options",9);
      }
      case "rebuild":return start(s.text);
      case "source":case "estimate":case "ingredient":return ingredient(i);
      case "accept":at().problem="";s.change=at().food.kind==="estimate"?"Estimate accepted":"Match confirmed";return nextRow();
      case "switch":{
        if(at().state===arg)return;
        remember("Preparation changed",s.index);pick(at(),"state",arg);return preflight();
      }
      case "remove":
        if(s.meal.rows.length===1)return go("discard");
        remember("Ingredient removed");s.meal.rows.splice(s.index,1);return nextRow();
      case "append":return openAdd("addition","review");
      case "appendLabel":return openAdd("photo","review");
      case "photo":case "manual": {
        if(s.stage==="describe"||s.stage==="clarify") {
          if(!s.listed && s.text.trim()&&!readText())return;
          return openAdd(id,s.stage);
        }
        return openLabel(id,s.stage==="photo"?s.scan.back:s.stage);
      }
      case "scan":
        if(s.stage==="today"||s.stage==="recipes"){resetDraft();s.text="";s.returnTo=s.stage;}
        return go("scan",10);
      case "barcode":return go("barcode");
      case "useBarcode":s.scan={profile:copy(labelSample),basis:100,photo:false,back:"barcode"};return go("label",10);
      case "editFacts":return openLabel(id,s.stage);
      case "labelBack":return go(s.scan.back);
      case "retake":return go("photo",10);
      case "takePhoto":return go("label",10);
      case "labelOats":case "labelCurd":case "choosePhoto":{
        const oats=id==="labelOats"||id==="choosePhoto"&&s.scan.basis===100;
        s.scan.profile=copy(oats?labelOats:labelSample);s.scan.basis=oats?30:100;
        return go("label",10);
      }
      case "review":return go("review",s.meal.rows.some(r=>r.problem==="pending")?6:s.meal.rows.some(r=>r.food?.kind==="product")?12:3);
      case "calories":return go("calories");
      case "calculated":remember("Calculated calories");return go("review");
      case "keep":s.meal.keep=!s.meal.keep;$("#demo [data-act=keep]").setAttribute("aria-checked",s.meal.keep);return;
      case "undo":
        if(s.history.length) {
          s.meal=s.history.pop();s.changed=-1;s.change="Undone";
          for(const row of s.meal.rows)if(row.problem==="pending"&&!s.jobs.has(identity(row))) {
            const food=s.cache.get(identity(row));if(food)row.food=copy(food);
            row.problem=!food?"absent":food.kind==="estimate"?"estimate":"";
          }
          return go("review");
        }
        return;
      case "discard":return go("discard");
      case "confirmDiscard":{
        const productRow=s.meal.rows.find(r=>r.food?.kind==="product"||r.problem==="pending");
        s.repeat=productRow?`150 ${productRow.unit} ${productRow.state==="before"?"raw ":productRow.state==="after"?"cooked ":""}${display(productRow)}`:"";
        resetDraft();s.text="";
        s.note="The draft was dropped. A product lookup does not log a meal.";
        return go("discarded",15);
      }
      case "repeat": {
        start(s.repeat);return logMeal();
      }
      case "save":
        if(!resolved(s.meal.rows)||s.answer.trim()) return error("Finish reviewing the ingredients first.");
        commitMeal();resetDraft();s.text="";return go("today",13);
    }
  }

  document.addEventListener("pointerdown",e=>{
    // Keep the sticky action under the finger while the keyboard is visible.
    if(e.target.closest(".card-footer button,.composer .go")&&document.activeElement.matches("input,textarea"))e.preventDefault();
  });
  document.addEventListener("click",e=>{
    if(e.target.hasAttribute("data-dismiss")) {
      if(e.target.classList.contains("dialog-veil"))return dismissDetails();
      return go("today",0);
    }
    const target=e.target.closest("button");
    if(!target)return;
    if(target.dataset.theme) {
      currentTheme=target.dataset.theme;theme(currentTheme);return;
    }
    if(target.id==="mode")return live?showBoard(chapter):playback(chapter*4);
    if(target.id==="reset")return live?playback(0):showBoard(0);
    if(target.dataset.act)onAction(target.dataset.act);
  });
  document.addEventListener("submit",e=>{
    e.preventDefault();
    const form=e.target;
    if(form.id==="label")return editFacts(form);
    if(form.id==="addition")return append(form.elements.namedItem("name").value);
    if(form.id==="calories"){
      remember("Calories adjusted");s.meal.override=+form.elements.namedItem("kcal").value;
      return go("review");
    }
    if(form.matches(".composer"))reply(s.answer);
  });
  document.addEventListener("input",e=>{
    const el=e.target;
    if(!el.closest("#demo"))return;
    error("");
    if(el.matches(".note textarea")) {
      const card=el.closest(".entry-card");
      $(".entry-error",card).textContent="";
      $(".note",card).removeAttribute("data-invalid");
      if(s.text!==el.value && s.listed) {
        resetDraft();s.answer="";s.stage="describe";s.scene=1;
        $(".collected",card).hidden=true;
        $(".collected",card).replaceChildren();
        s.note="Text changed. Tap Log meal to collect the updated ingredients.";
        panel();
      }
      s.text=el.value;
    }
    if(el.matches("[data-weight]"))weight(el);
    if(el.matches("[data-name]"))s.meal.name=el.value;
    if(el.matches("[data-reply]")){
      s.answer=el.value;
      const send=$(".go",el.form);
      send.disabled=!s.answer.trim();
      send.innerHTML=s.answer.trim()?"Apply":icon("send");
      syncReview();
    }
    if(el.matches("[data-search]")){
      const query=el.value.trim().toLowerCase();
      const options=$$("#demo .meal");
      options.forEach((button,i)=>{
        const recipe=s.recipes[i];
        button.hidden=![recipe.name,...recipe.rows.map(display)].join(" ").toLowerCase().includes(query);
      });
      $("#demo [data-empty]").hidden=options.some(btn=>!btn.hidden);
    }
  });
  document.addEventListener("change",e=>{
    const el=e.target;
    if(el.matches("[data-jump]"))return playback(+el.value);
    if(el.matches(".sample-select")&&el.value!=="")return start(samples[+el.value][1]);
    if(el.id==="theme"){currentTheme=el.value;theme(currentTheme);}
    if(el.matches("[data-slot]")){
      s.slot=el.value;
      el.parentElement.firstChild.textContent="Today · "+s.slot;
    }
    if(el.matches("#label [name=unit]")){
      $("#demo [data-unit]").textContent=el.value;$("#demo [name=eaten]").value="";
    }
  });
  document.addEventListener("focusin",e=>{
    if(e.target.matches("[data-weight],[data-name]")){
      delete e.target.dataset.edited;
      e.target.select();
    }
    fit();
  });
  document.addEventListener("focusout",()=>requestAnimationFrame(fit));
  document.addEventListener("keydown",e=>{
    if(e.isComposing)return;
    if(e.key==="Escape"){
      if(e.target.matches("textarea,input,select"))return e.target.blur();
      if($("#demo .details-dialog"))return dismissDetails();
      if($("#demo .entry-card"))return go("today",0);
      if(live)return showBoard(chapter);
    }
    if(!live&&(e.key==="ArrowLeft"||e.key==="ArrowRight"))return showBoard((chapter+(e.key==="ArrowLeft"?3:1))%4);
    if(e.key==="Enter"&&e.target.matches("[data-weight]")){
      if(s.stage==="clarify")logMeal();
      else e.target.blur();
    }
  });
  $(".swatches").innerHTML=Object.entries(themes).map(([name,colours])=>
    `<button data-theme="${name}" aria-label="${name}" title="${name}" style="--tone:#${colours.split(" ")[6]}"></button>`).join("");
  $("#reset").innerHTML=icon("reset")+"Reset";
  window.addEventListener("resize",fit);
  window.visualViewport?.addEventListener("resize",fit);
  window.visualViewport?.addEventListener("scroll",fit);
  theme(currentTheme);
  showBoard(0);
})();
