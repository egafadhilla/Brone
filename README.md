# ⚡ BRONE — Sistem Kelistrikan, BMS Hardware, Firmware & Monitoring

Repositori terpusat hasil pengembangan sistem kelistrikan dan **Battery Management System (BMS)** untuk **Robot BRONE** oleh **BRONE Electrical Team**. Mencakup desain skematik & PCB KiCad (beserta model 3D `.step`), firmware mikrokontroler **ESP32-S3 SuperMini / ESP32-S3-Zero**, aplikasi **Web Serial Debug & Monitoring Console**, serta dokumen referensi aktuator servo **Dynamixel XM530**.

---

## 📑 Daftar Isi

1. [Arsitektur Sistem](#arsitektur-sistem)
2. [Struktur Repositori](#struktur-repositori)
3. [Hardware & Desain PCB (`board_BMS`)](#hardware--desain-pcb-board_bms)
4. [Firmware BMS ESP32-S3 (`Firmware_BMS_BRONE`)](#firmware-bms-esp32-s3-firmware_bms_brone)
5. [Aplikasi Monitoring Real-Time (`BMS_Monitor_App`)](#aplikasi-monitoring-real-time-bms_monitor_app)
6. [Referensi Aktuator Dynamixel XM530](#referensi-aktuator-dynamixel-xm530)
7. [Pengembangan & Git Workflow](#pengembangan--git-workflow)
8. [Kontributor](#kontributor)

---

## Arsitektur Sistem

Sistem **Board Robot BRONE V2 (Rev 1.1)** mengelola distribusi daya *dual-source* (Baterai + Power Supply eksternal) untuk 4 subsistem utama robot secara terisolasi, terukur, dan terproteksi oleh ESP32-S3:

```mermaid
flowchart LR
    subgraph SRC["Sumber Daya (Dual-Source OR-ing)"]
        BAT4S["Baterai Li-ion 4S (12.0–16.8 V) / PSU 19 V"]
        BAT3S["Baterai LiPo 3S (9.6–12.6 V) / PSU 15 V"]
    end

    subgraph SENSE["Proteksi Awal & Pengukuran"]
        D1["Schottky D1 (4S)"]
        D4["Schottky D4 (3S)"]
        INA["INA3221 3-Channel (Shunt 9.09 mΩ)"]
    end

    subgraph MCU["Kontroler & Sensor"]
        ESP["ESP32-S3 SuperMini / Zero"]
        DS["2x DS18B20 (GPIO7)"]
        BZ["Buzzer BZ1 (GPIO1)"]
        RS["MAX485 RS-485 (GPIO10-12)"]
    end

    subgraph LOAD["Load Switch MOSFET + Fuse"]
        NUC["Intel NUC (CH1 • F1 12A • GPIO2)"]
        JET["NVIDIA Jetson (CH2 • F2 8A • GPIO3)"]
        OCR["OpenCR (CH2 • F3 8A • GPIO5)"]
        SRV["Servo XM530 (CH3 • F4 15A • GPIO6)"]
    end

    APP["BMS Monitor App (Web Serial / Chrome-Edge)"]

    BAT4S --> D1 --> INA
    BAT3S --> D4 --> INA
    INA --> NUC
    INA --> JET
    INA --> OCR
    INA --> SRV

    INA <-->|"I2C (GPIO8/9) & PV (GPIO4)"| ESP
    DS --> ESP
    ESP --> BZ
    ESP <--> RS
    ESP -->|"Sgn_Mk_X (via J13–J16)"| LOAD
    ESP <-->|"USB CDC Serial (115200 baud)"| APP
```

---

## Struktur Repositori

```text
Brone/
├── board_BMS/
│   └── Robot/
│       ├── Board_Robot_V2/
│       │   └── Board_Robot_V2/           # [UTAMA] PCB BMS BRONE V2 (Rev 1.1) — KiCad, PDF, 3D STEP
│       ├── Board_Robot/                  # Generasi V1 — Brone Robot BMS (Rev 0.1) — KiCad, 3D STEP
│       └── Board_Omni/
│           ├── Board_BMS_Omni/           # Board Omniwheel BRONE (Rev 0.1) — KiCad, 3D STEP
│           └── ESP32-DevKit-V1-DOIT-main/# Library footprint, simbol & 3D STEP ESP32 DevKit V1
├── Firmware_BMS_BRONE/
│   ├── Firmware_BMS_BRONE.ino            # Firmware utama BMS v1.3.0 (ESP32-S3)
│   ├── config.h                          # Pinout, kalibrasi shunt/Schottky & ambang proteksi
│   ├── ina3221_driver.h                  # Driver I2C register-level INA3221 (zero-dependency)
│   └── ds18b20_driver.h                  # Driver 1-Wire & dual DS18B20 non-blocking (zero-dependency)
├── BMS_Monitor_App/
│   ├── Buka_BMS_Monitor.bat              # Launcher 1-klik untuk Windows
│   ├── start_bms_app.py                  # Server HTTP lokal (127.0.0.1:8765) + auto-launch browser
│   ├── index.html                        # Antarmuka Web Serial Debug & Monitoring Console v1.3
│   ├── app.js                            # Logika Web Serial, grafik real-time, CSV logger & simulasi
│   └── style.css                         # Styling dashboard
├── Specifications XM530.docx             # Dokumen spesifikasi aktuator servo Dynamixel XM530
├── .gitignore                            # Aturan ignore file temp KiCad (.history, .lck, backup), Python, arsip
├── .gitattributes                        # Normalisasi line ending & penandaan file biner/3D STEP
└── README.md                             # Dokumentasi proyek ini
```

---

## Hardware & Desain PCB (`board_BMS`)

Seluruh desain hardware dibuat menggunakan **KiCad** dan dilengkapi model 3D (`.step`) untuk verifikasi mekanik terhadap sasis robot.

### 1. Board Robot BRONE V2 — Rev 1.1 *(Desain Utama & Aktif)*
Lokasi: [`board_BMS/Robot/Board_Robot_V2/Board_Robot_V2/`](board_BMS/Robot/Board_Robot_V2/Board_Robot_V2/)

Board BMS dan distribusi daya generasi kedua yang mengintegrasikan telemetri digital, kontrol *load switch* MOSFET per beban, *manual override switch*, serta dukungan sumber daya ganda (Baterai dan Adaptor/PSU).

- **File utama:** `Board_Robot_V2.kicad_sch`, `Board_Robot_V2.kicad_pcb`, `Board_Robot_V2.pdf`, `Board_Robot_V2.step`, `Board_Robot_V2_Complete.step` (serta rancangan modular awal `Power_Board_V2.kicad_sch` & `Telemetri_Board_V2.kicad_sch`).
- **Komponen kunci:**
  - `U1` **ESP32-S3-Zero / SuperMini** — mikrokontroler utama BMS.
  - `U2` **Modul INA3221** — sensor tegangan & arus 3 kanal via I2C (alamat default `0x40`).
  - `U3`, `U4` **2× DS18B20** — sensor suhu digital 1-Wire untuk pemantauan termal board/baterai.
  - `U5` **Mini560 5V** — regulator step-down catu daya logika 5V.
  - `U6` **MAX485 (5V TTL-to-RS485)** — antarmuka RS-485 (terbagi dengan `CON_Servo_1` & `CON_Servo_2`, dilengkapi pembagi tegangan `R1 1k / R2 2k` ke RX ESP32).
  - `BZ1` **Buzzer** — indikator audio bertingkat untuk peringatan DoD & fault.
  - `D1`–`D4` **Dioda Schottky** — proteksi & OR-ing untuk rail 4S (`D1`), rail 3S (`D2`, `D4`), dan regulator 5V (`D3`).
  - `J13`–`J16` **Header Manual Override Switch** — sakelar override manual untuk setiap load switch beban.

#### Alokasi Rail Daya, Fuse & Kalibrasi Shunt
Modul INA3221 dimodifikasi dengan resistor shunt paralel `R01 (10 mΩ)` di atas shunt bawaan `R100 (100 mΩ)`:

$$R_{\text{shunt,eff}} = \frac{0.100 \times 0.010}{0.100 + 0.010} = \frac{1}{110}\,\Omega \approx 9.0909\,\text{m}\Omega$$

Dengan rentang *full-scale* INA3221 `±163.8 mV`, jangkauan pengukuran arus meningkat hingga **±18.018 A** (resolusi `~4.4 mA/LSB`).

| Kanal INA3221 | Rail & Sumber Daya | Beban Robot | Fuse | Kontrol MOSFET (GPIO) | Kompensasi Drop Dioda ($V_f$) |
| :--- | :--- | :--- | :---: | :--- | :---: |
| **CH1** | `NUC_power_4S` — Li-ion 4S (12.0–16.8 V) / PSU 19 V | Intel NUC (`J1`) | `F1` 12 A | `GPIO2` (`Sgn_Mk_NUC`) | `+0.387 V` (`D1`) |
| **CH2** | `MCU_servo_power_3S` — LiPo 3S (9.6–12.6 V) / PSU 15 V | NVIDIA Jetson (`J2`) & OpenCR (`J3`) | `F2` 8 A + `F3` 8 A | `GPIO3` (`Jetson`), `GPIO5` (`OpenCR`) | `+0.313 V` (`D4`) |
| **CH3** | `MCU_servo_power_3S` — LiPo 3S (9.6–12.6 V) / PSU 15 V | Servo XM530 (`J4`, `J5`) | `F4` 15 A | `GPIO6` (`Sgn_Mk_Servo`) | `+0.313 V` (`D4`) |

#### Pemetaan Pin ESP32-S3 (`Board_Robot_V2`)

| Pin ESP32-S3 | Sinyal / Net | Fungsi |
| :---: | :--- | :--- |
| `GPIO1` | `BZ1` | Output Buzzer (mendukung Passive *melody* & Active *pulse*) |
| `GPIO2` | `Sgn_Mk_NUC` | Kontrol Load Switch MOSFET Intel NUC (Active HIGH, via `J13`) |
| `GPIO3` | `Sgn_Mk_Jetson` | Kontrol Load Switch MOSFET NVIDIA Jetson (Active HIGH, via `J14`) |
| `GPIO4` | `INA_PV` | Input *Power-Valid* INA3221 (open-drain, pull-up `R6` 10 kΩ) |
| `GPIO5` | `Sgn_Mk_OpenCR` | Kontrol Load Switch MOSFET OpenCR (Active HIGH, via `J15`) |
| `GPIO6` | `Sgn_Mk_Servo` | Kontrol Load Switch MOSFET Servo XM530 (Active HIGH, via `J16`) |
| `GPIO7` | `1_wire` | Bus 1-Wire untuk 2× sensor suhu DS18B20 (`U3`, `U4`) *(disarankan pull-up eksternal 4.7 kΩ)* |
| `GPIO8` / `GPIO9` | `I2C SDA` / `SCL` | Bus I2C 400 kHz ke INA3221 (`U2`) |
| `GPIO10` / `GPIO11` / `GPIO12` | `RS485 TX` / `RX` / `DE_RE` | Transceiver RS-485 MAX485 (`U6`) |

---

### 2. Board Robot V1 — Rev 0.1 *(Generasi Pertama)*
Lokasi: [`board_BMS/Robot/Board_Robot/`](board_BMS/Robot/Board_Robot/)

- Desain awal **Brone Robot BMS** menggunakan input baterai 3S ganda (`J1`, `J2`), proteksi tegangan lebih berbasis SCR *crowbar* (`D1: Q_SCR_KAG`) & Zener 18 V (`D2`), konektor boost converter eksternal (`J9`–`J12`), 3 fuse (`F1` 10 A, `F2` 5 A, `F4` 15 A), serta soket untuk Intel NUC, Jetson Orin, OpenCR, dan Servo.
- Dilengkapi model 3D `Board_Robot.step`.

---

### 3. Board Omniwheel BRONE — Rev 0.1
Lokasi: [`board_BMS/Robot/Board_Omni/`](board_BMS/Robot/Board_Omni/)

- Desain distribusi daya & antarmuka kendali untuk platform **Omniwheel BRONE**, mendukung 4× sistem driver motor **BTS** (`J1`–`J4`), sakelar daya & motor (`J9`, `J10`), input baterai LiPo (`J7`), step-down 5 V + regulator `AMS1117-5.0` (`U2`), dan polyfuse 1 A (`F1`).
- Dilengkapi library simbol, footprint 30-pin, dan model 3D **ESP32-DevKit-V1-DOIT** serta `Board_BMS_Omni.step`.

---

## Firmware BMS ESP32-S3 (`Firmware_BMS_BRONE`)

Lokasi: [`Firmware_BMS_BRONE/`](Firmware_BMS_BRONE/) — **Versi `1.3.0`**

Firmware dirancang **zero-dependency** (tidak membutuhkan library eksternal tambahan) karena driver register-level **INA3221** (`ina3221_driver.h`) dan mesin 1-Wire **DS18B20** non-blocking (`ds18b20_driver.h`) sudah dibangun langsung di dalam proyek.

### Fitur Utama Firmware
- **Pre-Start Safety Check (5 detik):** Saat boot/reload, seluruh MOSFET ditahan OFF selama 5 detik untuk memeriksa kestabilan tegangan dan mendeteksi *short circuit* / kebocoran MOSFET (`I >= 1.50 A` selama `200 ms`) sebelum menyalakan beban secara bertahap (*staggered boot* `250 ms`).
- **Auto-Deteksi Sumber Daya:** Membedakan otomatis antara mode **Baterai** vs **Power Supply Eksternal** (`>= 17.5 V` untuk PSU 19 V pada rail 4S; `>= 13.5 V` untuk PSU 15 V pada rail 3S) serta mengabaikan rail yang tidak terhubung (`< 3.0 V`) agar aman saat pengujian USB-only.
- **Proteksi Multi-Lapis (dengan Debounce Anti-Inrush):**
  - **OCP (Over-Current Protection):** CH1 `11.5 A`, CH2 `14.0 A`, CH3 `14.5 A` (debounce `300 ms`).
  - **OVP (Over-Voltage Protection):** Rail 4S `21.0 V`, Rail 3S `16.5 V` (debounce `300 ms`).
  - **UVP & DoD Cutoff:** Peringatan bertingkat pada **DoD 75%** & **DoD 85%**, dan **cutoff paksa MOSFET pada DoD 92%** (debounce `1500 ms`), disertai cadangan *hard UVP* (`12.60 V` pada 4S, `9.75 V` pada 3S).
  - **OTP (Over-Temperature Protection):** Peringatan `55 °C`, cutoff `70 °C`, pemulihan `60 °C` dari sensor DS18B20 (debounce `2000 ms`).
- **Auto Soft-Reload Pasca-Cutoff DoD 92%:** Ketika baterai yang habis dicabut lalu baterai baru dipasang kembali, sistem otomatis melakukan soft-reload (pre-check 5 detik → soft-start beban) tanpa memutus koneksi USB Serial Monitor.
- **Sistem Buzzer Non-Blocking (Pola DoD & Dering Nokia):**
  | Kondisi | Pola Bunyi Buzzer (`GPIO1`) |
  | :--- | :--- |
  | **4S Li-ion DoD ≥ 75%** | Beep **2×** setiap `2.0 detik` |
  | **4S Li-ion DoD ≥ 85%** | Beep **2×** setiap `0.5 detik` |
  | **3S LiPo DoD ≥ 75%** | Beep **1×** setiap `2.0 detik` |
  | **3S LiPo DoD ≥ 85%** | Beep **1×** setiap `0.5 detik` |
  | **DoD ≥ 92% (Cutoff MOSFET)** | Melodi **Dering Nokia (Gran Vals)** 1× lalu bunyi panjang terus-menerus hingga baterai dicabut |
- **Dua Mode Operasi & Penyimpanan NVS:**
  - **Mode Default (Auto BMS):** Menggunakan parameter aman bawaan pabrik secara otomatis.
  - **Mode Manual (User):** Mengizinkan kontrol MOSFET manual, tuning ambang proteksi, kalibrasi offset tegangan/gain arus, dan penyimpanan permanen ke **Flash NVS ESP32** (`savecfg`).
- **RS-485 Telemetry (Opsional):** Mendukung pengiriman paket JSON via MAX485 (`115200 baud`). *Auto-broadcast* dimatikan secara default agar tidak bertabrakan dengan paket Dynamixel XM530 di bus RS-485 yang sama.

### Pengaturan Upload di Arduino IDE
Buka [`Firmware_BMS_BRONE/Firmware_BMS_BRONE.ino`](Firmware_BMS_BRONE/Firmware_BMS_BRONE.ino) menggunakan **Arduino-ESP32 Core** dengan pengaturan berikut:

| Pengaturan Arduino IDE | Nilai |
| :--- | :--- |
| **Board** | `ESP32S3 Dev Module` |
| **USB CDC On Boot** | **`Enabled`** *(Wajib agar Serial Monitor & Web App terbaca)* |
| **CPU Frequency** | `240 MHz (WiFi)` |
| **Flash Size** | `4MB (32Mb)` |
| **Upload Speed** | `921600` |
| **Library Eksternal** | Tidak diperlukan *(built-in)* |

### Ringkasan Perintah Serial CLI (`115200 baud`)

| Perintah | Fungsi |
| :--- | :--- |
| `help` / `status` / `getcfg` | Tampilkan bantuan / telemetri saat ini / konfigurasi JSON aktif |
| `sysmode default` \| `manual` | Beralih antara Mode Default (otomatis) dan Mode Manual |
| `nuc` / `jetson` / `opencr` / `servo` / `all` `on`\|`off` | Kontrol load switch MOSFET *(khusus Mode Manual)* |
| `set <key> <val>` | Ubah parameter runtime (`dod1`, `dod2`, `dod_cut`, `ocp1..3`, `ovp4s`, `ovp3s`, `temp_cut`, `voff1..3`, `igain1..3`, dll.) |
| `savecfg` / `loaddef` | Simpan konfigurasi ke Flash NVS / kembalikan ke default pabrik |
| `cal` | Kalibrasi zero-offset arus 0 A (mematikan beban sementara) |
| `calv <4s\|3s\|1\|2\|3> <V>` | Kalibrasi offset tegangan (kompensasi dioda Schottky) terhadap multimeter |
| `reset` / `reload` | Reset latched fault / ulang siklus Pre-Start Safety Check 5 detik |
| `mode table` \| `json` / `stream on` \| `off` | Ubah format telemetri atau jeda aliran data |
| `mute` / `unmute` / `buzz passive`\|`active` | Kontrol mode buzzer |
| `testbuzz <4s75\|4s85\|3s75\|3s85\|nokia\|off>` | Uji pola bunyi buzzer langsung di hardware |
| `rs485 on`\|`off`\|`send` / `i2c` | Kontrol telemetri RS-485 / pindai perangkat I2C |

---

## Aplikasi Monitoring Real-Time (`BMS_Monitor_App`)

Lokasi: [`BMS_Monitor_App/`](BMS_Monitor_App/) — **Versi `1.3`**

Dashboard desktop/web lokal untuk memantau, mengkalibrasi, dan men-debug **BMS BRONE V2** secara real-time melalui **Web Serial API** tanpa perlu instalasi package Python tambahan.

### Cara Menjalankan
1. **Windows (1-Klik):** Klik ganda [`BMS_Monitor_App/Buka_BMS_Monitor.bat`](BMS_Monitor_App/Buka_BMS_Monitor.bat).
2. **Manual via Terminal:**
   ```powershell
   cd BMS_Monitor_App
   python start_bms_app.py
   ```
3. Server lokal akan aktif di `http://127.0.0.1:8765/index.html` dan otomatis membuka **Microsoft Edge** atau **Google Chrome** dalam mode jendela aplikasi (`--app`).
4. Klik **Hubungkan ESP32** dan pilih port COM ESP32-S3, atau klik **Simulasi** untuk mencoba tampilan tanpa perangkat keras.

> **Persyaratan:** Python 3 serta browser berbasis Chromium (**Google Chrome** atau **Microsoft Edge**) untuk dukungan Web Serial API.

### Fitur Aplikasi
- **4 Kartu Telemetri Live:** Tegangan terkalibrasi & raw INA, arus, shunt (mV), daya (W), kapasitas terpakai (mAh), status MOSFET, bar **SoC/DoD** (dengan marka 75% / 85% / 92%), suhu dual DS18B20, status pin `INA PV`, serta badge *Warning* & *Fault*.
- **Grafik Osiloskop Real-Time & Perekam CSV:** Plot tegangan dan arus 3 kanal (~60 detik @ 2 Hz) dengan tombol jeda, bersihkan, dan **Rekam CSV** untuk analisis data pengujian.
- **4 Tab Kerja Terpadu:**
  1. **Kontrol MOSFET & Buzzer:** Sakelar individual NUC / Jetson / OpenCR / Servo, Reset Fault, Reload 5s, Scan I2C, uji semua pola buzzer, dan kontrol RS-485.
  2. **Pengaturan Ambang & Proteksi:** Editor visual untuk seluruh ambang pre-check, DoD, OCP, OVP, PSU, suhu, dan penyimpanan permanen ke Flash NVS.
  3. **Kalibrasi Sensor INA3221:** Kalibrasi cepat tegangan berbasis pembacaan multimeter (`J6`/`J7`), kalibrasi nol arus (0 A), dan tuning offset/gain manual.
  4. **Serial Debug Console:** Terminal interaktif langsung ke CLI ESP32 dengan opsi filter paket JSON mentah.

---

## Referensi Aktuator Dynamixel XM530

Dokumen [`Specifications XM530.docx`](Specifications%20XM530.docx) menyimpan spesifikasi teknis aktuator servo **Dynamixel XM530** yang menjadi acuan desain rail daya Servo (`CH3`, Fuse `15 A`) dan bus RS-485 pada **Board Robot BRONE V2**:

| Parameter | Spesifikasi |
| :--- | :--- |
| **MCU & Sensor Posisi** | ARM Cortex-M3 (72 MHz, 32-bit) • Encoder absolut 12-bit contactless (ams AS5045, 4096 pulse/rev) |
| **Tegangan Input** | `10.0 – 14.8 V` *(Rekomendasi: `12.0 V` — cocok dengan LiPo 3S)* |
| **Torsi Stall & Arus** | `10.0 N·m` @ 11.1 V (`4.2 A`) • `10.6 N·m` @ 12.0 V (`4.4 A`) • `12.9 N·m` @ 14.8 V (`5.5 A`) |
| **Kecepatan Tanpa Beban** | `28 rpm` (11.1 V) • `30 rpm` (12.0 V) • `37 rpm` (14.8 V) • Rasio gear `272.5 : 1` |
| **Komunikasi** | RS-485 / TTL Multidrop Bus (`9,600 bps – 4.5 Mbps`), hingga 253 ID (`0–252`) |
| **Dimensi & Berat** | `33.5 × 58.5 × 44 mm` • `165 g` • Full Metal Gear • Suhu operasi `-5 ~ +80 °C` |

---

## Pengembangan & Git Workflow

Repositori ini telah dikonfigurasi dengan [`.gitignore`](.gitignore) dan [`.gitattributes`](.gitattributes) khusus proyek KiCad + Embedded:
- Folder backup lokal KiCad (`.history/`, `*-backups/`, `_restore_backup_*/`), file lock (`~*.lck`), state UI lokal (`*.kicad_prl`), cache Python (`__pycache__/`), serta arsip besar (`*.rar`, `*.7z`) diabaikan secara otomatis agar tidak mengganggu proses `commit`, `push`, dan `pull`.
- File 3D CAD (`*.step`, `*.STEP`) ditandai sebagai biner di `.gitattributes` untuk menjaga kecepatan operasi Git dan menghindari peringatan konversi LF/CRLF.

---

## Kontributor

- **Muhammad Ega Fadhilla Rahmat** [TE 2023] — *BRONE Electrical Team*
- Repositori: [github.com/egafadhilla/Brone](https://github.com/egafadhilla/Brone)
