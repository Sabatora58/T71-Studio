// Minimal config in the style of a CrinGraph-based site, written for tests.
const init_phones = ["Example Target"],
      DIR = "data/",                  // directory with graph files
      default_channels = ["L","R"];

// Specify which targets to display
const targets = [
    {
        type:"Δ" ,
        files: [
            "∆ Example DF",
            "∆ Example DF - 10dB Tilt"
//            "∆ Hidden Target"
        ]
    },
//    { type:"Old" , files:["Disabled One","Disabled Two"] },
    { type:"Reference" , files:[
        "Example Neutral",
//        "Commented Out",
        "Harman IE 2019"] }
//    ,{ type:"Reviewer",   files:["Someone", "Someone Else"] }
];

function watermark(svg) { return [svg, "not a target"]; }
