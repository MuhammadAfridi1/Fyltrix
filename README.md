<div align="center">

<img src="desktop/build/icon.png" width="96" alt="Fyltrix icon">

# Fyltrix

**Convert images, PDFs and Office files on your own computer. Nothing is uploaded.**

[![License: MIT](docs/images/badge-license.svg)](LICENSE)

### Download

[![Windows Setup](docs/images/download-windows.svg)](https://github.com/MuhammadAfridi1/Fyltrix/releases/latest/download/Fyltrix-Windows-Setup.exe)
[![Linux](docs/images/download-linux.svg)](https://github.com/MuhammadAfridi1/Fyltrix/releases/latest/download/Fyltrix-Linux.deb)

[Windows without installing](https://github.com/MuhammadAfridi1/Fyltrix/releases/latest/download/Fyltrix-Windows-Portable.exe) · [Linux AppImage](https://github.com/MuhammadAfridi1/Fyltrix/releases/latest/download/Fyltrix-Linux.AppImage)

[Features](#features) · [Install on Windows](#windows) · [Linux](#linux) · [How to use it](#how-to-use-it) · [Build it yourself](#build-it-yourself) · [Contributing](#contributing)

<img src="docs/images/home.png" width="820" alt="Fyltrix home screen, with a drop area for files and a tile for each tool">

</div>

## Why Fyltrix

Most free converters are websites: you upload your files to someone else's server and hope they get deleted. Fyltrix does the same jobs in a desktop app, so passports, contracts and family photos never leave your computer.

- **Private.** Files are converted on your computer. There is no account and no upload.
- **Simple.** Drop your files, choose what you want, save.
- **Up to 10 files at a time.** Save them separately or as one ZIP.
- **Cleans up.** Working copies are deleted after 60 minutes, or when you close the app. Your originals are never changed.
- **Hard to crash.** Each job runs in its own process with a time and memory limit, so a damaged file fails without taking the app down with it.

## Features

### Images

Convert, resize and compress photos, including HEIC photos from an iPhone.

- Opens JPG, PNG, WebP, BMP, TIFF and HEIC
- Saves as JPG, PNG, WebP, BMP or TIFF, with a different type for each file if you like
- Resizes in pixels, mm, cm or inches
- Removes location and camera data

<img src="docs/images/images.png" width="820" alt="Five images converted to JPG, with format and quality settings on the right">

### Passport photos

Crop a photo to an exact size, line up the face with the guides, and print a full sheet.

- Sizes for Pakistan, the United States, the United Kingdom, Canada, Australia and India, or your own size
- Print sheets for A4, Letter, 4 × 6 in and 5 × 7 in, saved as PDF or JPG

> [!IMPORTANT]
> Passport rules change. Check your passport office's official page before you print or submit a photo. The UK and Canada sizes were checked against the official pages in December 2026. The other countries' sizes haven't been confirmed that way, and the app says so when you pick one.

<img src="docs/images/passport.png" width="820" alt="Passport photo screen, with guide lines over a drawn portrait and the Pakistan size selected">

### PDF tools

| Tool | What it does |
| --- | --- |
| Merge | Joins several PDFs into one |
| Split | Makes several files from one |
| Organise pages | Reorders, rotates and deletes pages |
| Compress | Makes a PDF smaller |
| PDF to images | Saves pages as JPG or PNG |
| Images to PDF | Puts pictures into one PDF |
| Add a password | Locks a PDF |
| Remove a password | Unlocks a PDF when you know its password |

<img src="docs/images/organise.png" width="820" alt="Organise pages screen, showing six pages of a PDF with buttons to move, rotate and delete each one">

### Office files

- **Office to PDF** turns Word, Excel and PowerPoint files into PDFs. Macros never run.
- **PDF to Word** turns a PDF into a Word file you can edit. Letters, reports and simple tables usually convert well. Complex layouts may need fixing, and scanned pages can't be converted.

<img src="docs/images/office.png" width="820" alt="A Word file and an Excel file converted to PDF">

## Install

Fyltrix runs on 64-bit Intel and AMD computers.

### Windows

1. **[Download Fyltrix-Windows-Setup.exe](https://github.com/MuhammadAfridi1/Fyltrix/releases/latest/download/Fyltrix-Windows-Setup.exe)**
2. Open it and follow the steps.
3. If you see "Windows protected your PC", choose **More info**, then **Run anyway**. Windows says this because the app isn't signed yet.

To use Fyltrix without installing it, [download Fyltrix-Windows-Portable.exe](https://github.com/MuhammadAfridi1/Fyltrix/releases/latest/download/Fyltrix-Windows-Portable.exe) and open it. This version takes longer to start.

### Linux

**Ubuntu, Debian and Mint**

1. **[Download Fyltrix-Linux.deb](https://github.com/MuhammadAfridi1/Fyltrix/releases/latest/download/Fyltrix-Linux.deb)**
2. In the folder where you saved it, run:

   ```bash
   sudo apt install ./Fyltrix-Linux.deb
   ```

**Other Linux systems**

1. **[Download Fyltrix-Linux.AppImage](https://github.com/MuhammadAfridi1/Fyltrix/releases/latest/download/Fyltrix-Linux.AppImage)**
2. In the folder where you saved it, run:

   ```bash
   chmod +x Fyltrix-Linux.AppImage
   ./Fyltrix-Linux.AppImage
   ```

Older versions are on the [Releases page](../../releases).

### What works where

| | Windows | Linux |
| --- | --- | --- |
| Images, passport photos and PDF tools | Yes | Yes |
| Office to PDF | Needs Microsoft Office or LibreOffice | Needs LibreOffice |
| PDF to Word | Needs Microsoft Word | Not available |

Office to PDF has been tested with Microsoft Office. Using it with LibreOffice hasn't been tested yet, so reports are welcome.

## How to use it

1. **Add your files.** Drop them on the home screen, or pick a tool first.
2. **Choose what you want**, such as the file type or size.
3. **Convert, then save.** Save files one by one, all together, or as one ZIP.

Limits: 10 files at a time, 200 MB per file, 150 megapixels per image and 1,000 pages per PDF.

## Build it yourself

You need [Python 3.14](https://www.python.org/downloads/) and [Node.js 24](https://nodejs.org/).

**Build the installers**

| On | Run |
| --- | --- |
| Windows | `scripts\build-windows.bat` |
| Linux | `bash scripts/build-unix.sh` |

The finished files appear in `desktop/release`.

**Run it from the source code** (Windows; on Linux, use `.venv/bin/python` instead of `.venv\Scripts\python`)

```bat
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt

cd ..\frontend
npm ci
npm run build

cd ..\desktop
npm ci
npm start
```

**Run the tests**

```bat
cd backend
.venv\Scripts\python -m pytest
```

Tests that need Office or LibreOffice are skipped when neither is installed.

### How it is put together

| Folder | What it is | Built with |
| --- | --- | --- |
| `backend/` | The engine that converts files | Python, FastAPI, Pillow, pikepdf, PDFium |
| `frontend/` | The screens | React, TypeScript, Tailwind CSS |
| `desktop/` | The app window and installers | Electron |
| `scripts/` | Build scripts | |
| `mobile/` | An unfinished Android version, on hold | Capacitor |

The window starts the engine on your own computer only. The two share a new secret key each time the app opens, and the engine refuses any request without it.

## Contributing

Bug reports, ideas and code are welcome.

1. For a bug, [open an issue](../../issues) with your system, the steps, and what happened. Don't attach private files.
2. For a code change, fork the project and make a branch.
3. Run the tests, and add one if you fixed a bug.
4. Open a pull request that says what changed and why.

Useful places to start: testing Office to PDF with LibreOffice, and adding passport sizes with a link to the official rules.

## Made by

- **Muhammad Saad Afridi**: [@MuhammadAfridi1](https://github.com/MuhammadAfridi1)
- **Jawaria Javid**: [@Jawaria-Javid](https://github.com/Jawaria-Javid)

## License

The Fyltrix source code is under the [MIT License](LICENSE).

The downloadable apps also contain other open-source libraries under their own licences. One of them, x265 (part of HEIC photo support), is under the GPL version 2.
