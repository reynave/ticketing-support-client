import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  ViewChild,
  inject,
} from '@angular/core';
import EditorJS from '@editorjs/editorjs';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../../core/services/api.service';
import {
  buildEditorTools,
  EditorImageUploader,
  EditorImageUploadResult,
} from './editorjs-tools.config';

export interface EditorContentValue {
  /** Data Editor.js siap simpan (`{ time, blocks, version }`); null bila kosong. */
  json: any | null;
  /** Teks polos (validasi `required` form + fallback payload `description`). */
  plainText: string;
  /** true bila editor berisi teks / gambar / embed. */
  hasContent: boolean;
}

/**
 * Editor konten Editor.js untuk field form yang BELUM punya ticket id
 * (mis. Description di halaman Create Case client portal).
 *
 * Berbeda dengan `rich-content-editor` milik `ng18` (draft JSON + publish HTML
 * ke ticket yang sudah ada), komponen ini murni editor form:
 * - tidak memanggil `GET/PUT /ticket/:id/content/:field`;
 * - perubahan dikirim ke parent lewat `(changed)` (JSON + teks polos);
 * - gambar diunggah ke `uploadPath` (default `POST /client-portal/cases/image`)
 *   yang menyimpan file di `server/uploads/` — folder yang sama dengan `ng18`.
 *
 * Render JSON -> HTML tetap dilakukan SERVER saat create (`descriptionJson`),
 * jadi HTML dari client tidak pernah dipercaya.
 */
@Component({
  selector: 'app-editor-content',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './editor-content.component.html',
  styleUrl: './editor-content.component.css',
})
export class EditorContentComponent implements AfterViewInit, OnDestroy {
  /** Endpoint upload gambar (relatif terhadap `apiBaseUrl`). */
  @Input() uploadPath = '/client-portal/cases/image';
  @Input() placeholder = 'Describe the issue or request in detail...';
  @Input() minHeight = 180;

  /** Dipancarkan tiap isi editor berubah (debounce) & setelah upload selesai. */
  @Output() changed = new EventEmitter<EditorContentValue>();
  /** true saat ada upload gambar berjalan (parent bisa mengunci tombol submit). */
  @Output() uploadStateChange = new EventEmitter<boolean>();

  @ViewChild('holder') private holder?: ElementRef<HTMLDivElement>;

  private readonly apiService = inject(ApiService);

  private editor: EditorJS | null = null;
  private editorReady = false;
  private destroyed = false;
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private uploadInFlight = 0;
  private pasteFallbackAttached = false;

  errorMessage = '';

  get uploadingImages(): boolean {
    return this.uploadInFlight > 0;
  }

  ngAfterViewInit(): void {
    // Jeda satu tick agar holder punya lebar terukur sebelum Editor.js init.
    setTimeout(() => void this.initEditor());
  }

  ngOnDestroy(): void {
    this.destroyed = true;

    if (this.changeTimer) {
      clearTimeout(this.changeTimer);
      this.changeTimer = null;
    }

    this.destroyEditor();
  }

  private async initEditor(): Promise<void> {
    if (this.editor || this.destroyed || !this.holder) {
      return;
    }

    const config: any = {
      holder: this.holder.nativeElement,
      placeholder: this.placeholder,
      autofocus: false,
      minHeight: this.minHeight,
      tools: buildEditorTools(this.buildImageUploader()),
      onChange: () => this.handleEditorChange(),
    };

    this.editor = new EditorJS(config);

    try {
      await this.editor.isReady;
      this.editorReady = true;
      this.attachPasteFallback();
    } catch {
      this.editorReady = false;
      this.errorMessage = 'Failed to initialize the editor.';
    }
  }

  private destroyEditor(): void {
    if (!this.editor) {
      return;
    }

    this.detachPasteFallback();

    try {
      this.editor.destroy();
    } catch {
      // noop
    }

    this.editor = null;
    this.editorReady = false;
  }

  // -------------------------------------------------------------- nilai editor
  private handleEditorChange(): void {
    if (this.destroyed) {
      return;
    }

    // Saat upload gambar berjalan, blok Image masih berisi preview base64;
    // nilai final baru dikirim setelah upload selesai (lihat `uploadImage`).
    if (this.uploadInFlight > 0) {
      return;
    }

    if (this.changeTimer) {
      clearTimeout(this.changeTimer);
    }

    this.changeTimer = setTimeout(() => {
      this.changeTimer = null;
      void this.emitCurrentValue();
    }, 250);
  }

  private async emitCurrentValue(): Promise<void> {
    const value = await this.getContent();

    if (!this.destroyed) {
      this.changed.emit(value);
    }
  }

  /** Baca isi editor saat ini (dipakai parent sebelum submit). */
  async getContent(): Promise<EditorContentValue> {
    if (!this.editor || !this.editorReady) {
      return { json: null, plainText: '', hasContent: false };
    }

    let data: any = null;

    try {
      data = await this.editor.save();
    } catch {
      data = null;
    }

    return this.buildValue(data);
  }

  /** Ubah data Editor.js menjadi JSON + teks polos + flag berisi/tidak. */
  private buildValue(data: any): EditorContentValue {
    const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
    const lines: string[] = [];
    let hasContent = false;

    for (const block of blocks) {
      const type = String(block?.type || '');
      const d = block?.data || {};
      const text = this.htmlToPlainText(d?.text ?? '');

      switch (type) {
        case 'paragraph':
          if (text) {
            lines.push(text);
            hasContent = true;
          }
          break;

        case 'header':
        case 'quote':
        case 'warning': {
          if (text) {
            lines.push(text);
            hasContent = true;
          }

          if (type === 'quote') {
            const caption = this.htmlToPlainText(d?.caption ?? '');
            if (caption) {
              lines.push(caption);
              hasContent = true;
            }
          }

          if (type === 'warning') {
            const message = this.htmlToPlainText(d?.message ?? '');
            if (message) {
              lines.push(message);
              hasContent = true;
            }
          }
          break;
        }

        case 'list':
        case 'checklist': {
          const items = Array.isArray(d?.items) ? d.items : [];
          const texts = items
            .map((item: any) =>
              this.htmlToPlainText(typeof item === 'string' ? item : item?.content ?? item?.text ?? ''),
            )
            .filter(Boolean);

          if (texts.length) {
            lines.push(...texts);
            hasContent = true;
          }
          break;
        }

        case 'table': {
          const rows = Array.isArray(d?.content) ? d.content : [];
          const cells = rows
            .flat()
            .map((cell: any) => this.htmlToPlainText(cell))
            .filter(Boolean);

          if (cells.length) {
            lines.push(cells.join(' | '));
            hasContent = true;
          }
          break;
        }

        case 'code':
          if (d?.code) {
            lines.push(String(d.code));
            hasContent = true;
          }
          break;

        case 'delimiter':
          break;

        case 'image': {
          const caption = this.htmlToPlainText(d?.caption ?? '');
          const url = d?.file?.url || '';

          lines.push(caption || '[image]');

          if (url || caption) {
            hasContent = true;
          }
          break;
        }

        case 'embed':
          if (d?.source || d?.embed) {
            lines.push(String(d?.source || '[embed]'));
            hasContent = true;
          }
          break;

        default:
          if (text) {
            lines.push(text);
            hasContent = true;
          }
          break;
      }
    }

    const plainText = lines.join('\n').trim();

    return {
      json: hasContent ? data : null,
      plainText,
      hasContent: hasContent && plainText !== '',
    };
  }

  /** Buang tag HTML dari teks inline Editor.js (mis. `<b>`, `<a href>`). */
  private htmlToPlainText(value: any): string {
    const raw = String(value ?? '').trim();

    if (!raw) {
      return '';
    }

    const container = document.createElement('div');
    container.innerHTML = raw;

    return (container.textContent || '').replace(/\s+/g, ' ').trim();
  }

  // ------------------------------------------------------------------ gambar
  // Uploader kustom blok Image (`@editorjs/image`).
  // File SELALU dikirim ke backend (`POST {uploadPath}`, multipart field "image")
  // sehingga tersimpan di `server/uploads/`. Base64 JANGAN disimpan di JSON:
  // JSON membengkak dan sanitizer server membuang `src` data URL saat render.

  /** MIME gambar yang diterima server (`server/middlewares/upload.middleware.js`). */
  private static readonly IMAGE_EXT_BY_MIME: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
  };

  /**
   * Kedua method berupa arrow function (bukan method `this`) karena Image tool
   * memanggil `uploadByFile` secara DETACHED di jalur pilih-file
   * (`const r = uploader.uploadByFile; r(file)`) — `this` akan hilang.
   */
  private buildImageUploader(): EditorImageUploader {
    return {
      uploadByFile: (file: File | Blob) => this.uploadImage(file),
      uploadByUrl: (url: string) => this.uploadImageFromUrl(url),
    };
  }

  private async uploadImage(file: File | Blob, fileNameHint?: string): Promise<EditorImageUploadResult> {
    const prepared = await this.prepareImageFile(file, fileNameHint);

    if (!prepared) {
      this.errorMessage = 'Unsupported image format. Use PNG, JPG, GIF, or WEBP.';
      return { success: 0, message: this.errorMessage };
    }

    const formData = new FormData();
    // Field name wajib "image": server memakai `uploadImage.single('image')`.
    formData.append('image', prepared.blob, prepared.fileName);

    this.setUploadInFlight(this.uploadInFlight + 1);

    try {
      const response = await firstValueFrom(this.apiService.postForm(this.uploadPath, formData));
      const url: string = response?.data?.url || '';

      if (!url) {
        this.errorMessage = 'Server did not return an image URL.';
        return { success: 0, message: this.errorMessage };
      }

      this.errorMessage = '';
      return { success: 1, file: { url } };
    } catch (error: any) {
      // Tampilkan sebab asli: 413 (> 5MB), 400 (tipe/field salah), 401 (token).
      this.errorMessage = error?.error?.message || 'Failed to upload image.';
      return { success: 0, message: this.errorMessage };
    } finally {
      this.setUploadInFlight(this.uploadInFlight - 1);

      // Semua upload selesai → blok Image sudah memuat URL server, kirim nilai final.
      if (this.uploadInFlight === 0 && !this.destroyed) {
        void this.emitCurrentValue();
      }
    }
  }

  private setUploadInFlight(next: number): void {
    const wasUploading = this.uploadInFlight > 0;
    this.uploadInFlight = Math.max(0, next);
    const isUploading = this.uploadInFlight > 0;

    if (wasUploading !== isUploading) {
      this.uploadStateChange.emit(isUploading);
    }
  }

  /**
   * Handler `uploadByUrl` milik Image tool — dipanggil untuk `<img src="...">`
   * hasil paste dan URL gambar yang diketik di teks.
   * - `data:` / `blob:` : gambarnya ada di clipboard → unggah ke server.
   * - `http(s)`         : biarkan hotlink (hindari SSRF di backend & CORS browser).
   */
  private async uploadImageFromUrl(url: string): Promise<EditorImageUploadResult> {
    const source = (url || '').trim();

    if (!source) {
      return { success: 0 };
    }

    if (/^(data|blob):/i.test(source)) {
      try {
        const blob = await (await fetch(source)).blob();
        const ext = EditorContentComponent.IMAGE_EXT_BY_MIME[blob.type.toLowerCase()] || 'png';

        return await this.uploadImage(blob, `paste-${Date.now()}.${ext}`);
      } catch {
        this.errorMessage = 'Failed to read the pasted image.';
        return { success: 0, message: this.errorMessage };
      }
    }

    return { success: 1, file: { url: source } };
  }

  // ------------------------------------------------------ paste dari clipboard
  // Editor.js hanya memproses paste file bila MIME cocok `pasteConfig.files`
  // milik Image tool (`image/*`). Clipboard yang mengirim `type` kosong (mis.
  // screenshot dari aplikasi tertentu) berakhir tanpa blok — ditangani listener
  // capture di bawah (berjalan sebelum listener Editor.js di holder).

  private attachPasteFallback(): void {
    if (this.pasteFallbackAttached) {
      return;
    }

    document.addEventListener('paste', this.handlePasteCapture, true);
    this.pasteFallbackAttached = true;
  }

  private detachPasteFallback(): void {
    if (!this.pasteFallbackAttached) {
      return;
    }

    document.removeEventListener('paste', this.handlePasteCapture, true);
    this.pasteFallbackAttached = false;
  }

  private readonly handlePasteCapture = (event: ClipboardEvent): void => {
    if (this.destroyed || !this.editorReady || !this.holder) {
      return;
    }

    const target = event.target as Node | null;

    // Abaikan paste di luar editor ini (listener dipasang di `document`).
    if (!target || !this.holder.nativeElement.contains(target)) {
      return;
    }

    const files = this.readClipboardFiles(event.clipboardData);

    if (!files.length) {
      return;
    }

    // MIME sudah jelas gambar → biarkan Editor.js (preview + preloader bawaan).
    if (files.every((file) => /^image\//i.test(file.type || ''))) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    void this.insertPastedImages(files);
  };

  private readClipboardFiles(data: DataTransfer | null): File[] {
    if (!data) {
      return [];
    }

    const files = Array.from(data.files || []);

    if (files.length) {
      return files;
    }

    // Sebagian aplikasi hanya mengisi `items`, bukan `files`.
    return Array.from(data.items || [])
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => !!file);
  }

  /** Unggah gambar hasil paste, lalu sisipkan blok Image (berurutan). */
  private async insertPastedImages(files: File[]): Promise<void> {
    for (const file of files) {
      const result = await this.uploadImage(file, file.name);

      if (result.success === 1 && result.file?.url) {
        this.insertImageBlock(result.file.url);
      }
    }
  }

  private insertImageBlock(url: string): void {
    if (!this.editor) {
      return;
    }

    try {
      this.editor.blocks.insert('image', {
        file: { url },
        caption: '',
        withBorder: false,
        stretched: false,
        withBackground: false,
      });
    } catch {
      this.errorMessage = 'Failed to insert the image into the editor.';
    }
  }

  /**
   * Normalisasi blob sebelum dikirim: MIME + nama file harus pasti. Clipboard
   * kadang mengirim `type` kosong, padahal server menentukan nama simpan dari
   * ekstensi file. Tipe dideteksi dari magic bytes (cara yang sama dengan
   * `editor-test/server.js` & `ng18`).
   */
  private async prepareImageFile(
    file: File | Blob,
    fileNameHint?: string,
  ): Promise<{ blob: Blob; fileName: string } | null> {
    const originalName = (fileNameHint || (file as File).name || '').trim();
    const declaredExt = EditorContentComponent.IMAGE_EXT_BY_MIME[(file.type || '').toLowerCase()];

    if (declaredExt) {
      return { blob: file, fileName: this.withExtension(originalName, declaredExt) };
    }

    const detected = await this.detectImageType(file);

    if (!detected) {
      return null;
    }

    // `slice()` dipakai (bukan `new File`) agar blob mendapat MIME yang benar
    // tanpa bergantung pada dukungan konstruktor `File`.
    return {
      blob: file.slice(0, file.size, detected.mime),
      fileName: this.withExtension(originalName, detected.ext),
    };
  }

  /** Deteksi format gambar dari 16 byte pertama (PNG/JPEG/GIF/WEBP). */
  private async detectImageType(file: Blob): Promise<{ mime: string; ext: string } | null> {
    try {
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      const startsWith = (bytes: number[], offset = 0): boolean =>
        bytes.every((byte, index) => head[offset + index] === byte);

      if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        return { mime: 'image/png', ext: 'png' };
      }
      if (startsWith([0xff, 0xd8, 0xff])) {
        return { mime: 'image/jpeg', ext: 'jpg' };
      }
      if (startsWith([0x47, 0x49, 0x46, 0x38])) {
        return { mime: 'image/gif', ext: 'gif' };
      }
      // WEBP: "RIFF" + 4 byte ukuran berkas + "WEBP".
      if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) {
        return { mime: 'image/webp', ext: 'webp' };
      }

      // SVG (berbasis teks) sengaja tidak diterima — server menolaknya (XSS).
      return null;
    } catch {
      return null;
    }
  }

  /** Pastikan nama file punya ekstensi gambar. */
  private withExtension(name: string, ext: string): string {
    const base = (name || 'image').replace(/[\\/]/g, '-');

    return /\.[a-z0-9]+$/i.test(base) ? base : `${base}.${ext}`;
  }
}
