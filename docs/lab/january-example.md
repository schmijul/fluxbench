# 1N4148 forward DC · synthetic · V2 ceiling

Frozen prediction SHA-256 `0236e840bdaf7571bc0f4232c5a4e51c8d0f24e201024dccdbb4903ec23d1a16`
**passed** · maximum absolute error 10.703 mV · limit 40 mV · model planning band ±300 mV
Validation RMSE on six held-out points = 0.2921 mV. Errors are observation minus model. Reading uncertainties are standard (k = 1).

|Split|Target mA|Corrected mA ± u|A1 mV|Observed mV ± u|A1 error mV|Fit error mV|
|---|---:|---:|---:|---:|---:|---:|
|train|0.10000|0.10000 ± 0.00116|479.88690|487.15980 ± 0.64883|7.27290|-0.19409|
|held_out|0.15000|0.15000 ± 0.00116|498.28872|505.85083 ± 0.64884|7.56211|-0.19080|
|train|0.22000|0.22000 ± 0.00116|515.68366|523.52423 ± 0.64884|7.84057|-0.18241|
|held_out|0.33000|0.33000 ± 0.00116|534.11975|542.26343 ± 0.64884|8.14369|-0.16523|
|train|0.47000|0.47000 ± 0.00116|550.22448|558.64280 ± 0.64884|8.41832|-0.13998|
|held_out|0.68000|0.68000 ± 0.00116|567.08137|575.80127 ± 0.64884|8.71990|-0.09886|
|train|0.82000|0.82000 ± 0.00116|575.64441|584.52500 ± 0.64884|8.88059|-0.07019|
|held_out|1.00000|1.00000 ± 0.00117|584.73950|593.79770 ± 0.64884|9.05820|-0.03252|
|train|1.50000|1.50000 ± 0.00118|603.39725|612.84903 ± 0.64885|9.45178|0.07514|
|held_out|2.00000|2.00000 ± 0.00121|616.71764|626.48240 ± 0.64886|9.76476|0.18525|
|train|3.00000|3.00000 ± 0.00127|635.65940|645.93380 ± 0.64887|10.27440|0.40895|
|held_out|4.00000|4.00000 ± 0.00135|649.26380|659.96713 ± 0.64889|10.70333|0.63502|

## Fit, validity and raw record

```json
{
  "fit": {
    "IS_A": 2.52e-09,
    "RS_ohm": 0.568,
    "slope_V": 0.04602051980548777
  },
  "raw": {
    "bounds": {
      "accuracy_A": 2e-06,
      "accuracy_V": 0.001,
      "setup_A": 1e-07,
      "setup_V": 0.0005
    },
    "cool_s": 10,
    "format": "fluxbench.forward.v2",
    "freeze_sha256": "0236e840bdaf7571bc0f4232c5a4e51c8d0f24e201024dccdbb4903ec23d1a16",
    "input_ohm": 10000000,
    "instruments": {
      "ammeter": {
        "calibration": "synthetic",
        "id": "mock-ammeter"
      },
      "supply": {
        "calibration": "synthetic",
        "id": "mock-supply"
      },
      "voltmeter": {
        "calibration": "synthetic",
        "id": "mock-voltmeter"
      }
    },
    "origin": "synthetic",
    "part": "1N4148",
    "photo": "synthetic: no hardware",
    "points": [
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0001000187,
          0.0001000487,
          0.0001000787
        ],
        "raw_V": [
          0.487046,
          0.4871598,
          0.4872736
        ],
        "series_ohm": 10000,
        "supply_V": 1.5372,
        "target_A": 0.0001
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0001500056,
          0.0001500506,
          0.0001500956
        ],
        "raw_V": [
          0.505737,
          0.5058508,
          0.5059647
        ],
        "series_ohm": 10000,
        "supply_V": 2.0559,
        "target_A": 0.00015
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0002199863,
          0.0002200524,
          0.0002201184
        ],
        "raw_V": [
          0.5234104,
          0.5235242,
          0.5236381
        ],
        "series_ohm": 10000,
        "supply_V": 2.7735,
        "target_A": 0.00022
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0003299552,
          0.0003300542,
          0.0003301532
        ],
        "raw_V": [
          0.5421496,
          0.5422634,
          0.5423773
        ],
        "series_ohm": 10000,
        "supply_V": 3.8923,
        "target_A": 0.00033
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0004699149,
          0.0004700559,
          0.0004701969
        ],
        "raw_V": [
          0.5585289,
          0.5586428,
          0.5587567
        ],
        "series_ohm": 10000,
        "supply_V": 5.3086,
        "target_A": 0.00047
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0006798536,
          0.0006800576,
          0.0006802616
        ],
        "raw_V": [
          0.5756873,
          0.5758013,
          0.5759152
        ],
        "series_ohm": 10000,
        "supply_V": 7.4258,
        "target_A": 0.00068
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0008198124,
          0.0008200585,
          0.0008203045
        ],
        "raw_V": [
          0.584411,
          0.584525,
          0.584639
        ],
        "series_ohm": 10000,
        "supply_V": 8.8345,
        "target_A": 0.00082
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0009997594,
          0.0010000594,
          0.0010003594
        ],
        "raw_V": [
          0.5936837,
          0.5937977,
          0.5939117
        ],
        "series_ohm": 10000,
        "supply_V": 10.6438,
        "target_A": 0.001
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0014996113,
          0.0015000613,
          0.0015005113
        ],
        "raw_V": [
          0.6127349,
          0.612849,
          0.6129632
        ],
        "series_ohm": 1000,
        "supply_V": 2.1628,
        "target_A": 0.0015
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0019994626,
          0.0020000626,
          0.0020006627
        ],
        "raw_V": [
          0.6263681,
          0.6264824,
          0.6265967
        ],
        "series_ohm": 1000,
        "supply_V": 2.6765,
        "target_A": 0.002
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.0029991646,
          0.0030000646,
          0.0030009646
        ],
        "raw_V": [
          0.6458193,
          0.6459338,
          0.6460483
        ],
        "series_ohm": 1000,
        "supply_V": 3.6959,
        "target_A": 0.003
      },
      {
        "limit_A": 0.005,
        "raw_A": [
          0.003998866,
          0.004000066,
          0.004001266
        ],
        "raw_V": [
          0.6598524,
          0.6599671,
          0.6600819
        ],
        "series_ohm": 1000,
        "supply_V": 4.71,
        "target_A": 0.004
      }
    ],
    "sample": "mock",
    "settle_s": 2,
    "setup": "CV + / series resistor / A / anode / cathode / CV -, V at diode",
    "started_utc": "2026-12-30T09:08:50Z",
    "temperature_C": 27
  },
  "validity": {
    "max_A": 0.004000000003286667,
    "min_A": 9.999998402e-05,
    "mode": "forward DC",
    "temperature_C": 27
  }
}
```
