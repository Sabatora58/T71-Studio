# Research note format (one JSON file per game: analysis/research/<id>.json)

```json
{
  "id": "valorant",
  "title": "VALORANT",
  "researchedAt": "2026-12-02",
  "spatial": {
    "engineOrMiddleware": "e.g. Wwise / Unreal audio / proprietary + source",
    "headphoneSpatialization": "what the game does for headphones (built-in HRTF? name of the option, default state, since when)",
    "multichannelOutput": "does the game output 5.1/7.1 when Windows is set to 7.1? what happens to its HRTF then?",
    "recommendedForHeadphones": "what developers / pro players / reliable guides recommend (stereo+HRTF vs 7.1 virtual surround) and why",
    "sources": ["url", "..."]
  },
  "inGameSettings": [
    { "name": "exact option name", "recommended": "value", "why": "…", "source": "url" }
  ],
  "footsteps": {
    "summary": "frequency content of enemy footsteps as far as published sources establish it",
    "bands": [ { "fromHz": 2000, "toHz": 5000, "role": "transient / click", "evidence": "measured spectrogram | developer statement | community consensus | single opinion", "source": "url" } ],
    "notes": "enemy vs teammate vs own footsteps mix differences, surface dependence, vertical cues, known bugs, patch dates"
  },
  "maskers": [
    { "sound": "gunfire | explosions | abilities | ambience | music", "bands": "where its energy sits", "notes": "…", "source": "url" }
  ],
  "publishedEqPresets": [
    {
      "name": "preset name", "author": "who published it", "url": "url", "target": "what gear/software it is for (Sonar, Equalizer APO, Wavelet, …)",
      "filters": [ { "type": "PK|LS|HS|HP|LP|GEQ", "freqHz": 3000, "gainDb": 4.0, "q": 1.2 } ],
      "preampDb": -4.0,
      "reliability": "high|medium|low", "comment": "why"
    }
  ],
  "otherCues": [ { "cue": "reload / plant / defuse / ability", "bands": "…", "source": "url" } ],
  "confidence": "overall: high|medium|low and what is still unknown",
  "allSources": [ { "url": "…", "what": "one line", "type": "official|measurement|guide|forum|video" } ]
}
```

Rules: every factual claim needs a source URL you actually opened. Numbers you could not find stay `null` — never invent values. Summaries in your own words (no long quotes).
