# Synthetic save benchmark

Baseline 65cabc9a5b45caae93eef78001e810cbcae74190. Run from this checkout with Python Playwright installed, baseline available in git and CHROMIUM set to the browser executable. Run python benchmarks/save.py. The checked-in save.jsonl is the original output.

Chromium 158 headless, fresh context per click, fixture token, no remembered credentials. Local routes only, GitHub fetch simulated with a 50 ms timer per request and a 64 KiB padding field. Connect, alter padding via studyBridge, click GitHub save. Alternate AB then BA. old=true uses git show. put is ms from captured button click to successful mock PUT response creation after conditional SHA check and decoding. ui is ms to observed confirmation. No real network, preflight or GitHub commit timing. Both variants make five GETs and one PUT. Independent privacy and legacy checks overlap twice. Failures abort the script.

|variant|n|mean ms|median ms|nearest-rank p95 ms|UI mean ms|bytes|extra call runs|
|---|---|---|---|---|---|---|---|
|old|20|321.62|320.9|328.4|326.51|65720|0|
|new|20|225.84|221.15|244.2|230.47|65720|0|
