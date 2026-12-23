import { CommonModule } from '@angular/common';
import { Component, OnInit, ViewChild, inject } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { ApiService } from '../../../core/services/api.service';
import {
  EditorContentComponent,
  EditorContentValue,
} from '../../../shared/ui/editor-content/editor-content.component';

interface CaseCreateForm {
  title: string;
  description: string;
  projectId: string;
  assignTo: string;
  submitDate: string;
  targetCompletionDate: string;
  ticketStatusId: string;
  ticketCategoryId: string;
  severityId: string;
  deadlineDateTime: string;
  productChildId: string;
}

/**
 * Halaman Create Case (menggantikan modal di `case-list`).
 * Isi form & payload sama seperti modal sebelumnya; bedanya tombol
 * "Create Case" di list sekarang navigasi ke route `cases/create`.
 */
@Component({
  selector: 'app-case-create',
  standalone: true,
  imports: [CommonModule, FormsModule, EditorContentComponent],
  templateUrl: './case-create.component.html',
  styleUrl: './case-create.component.css',
})
export class CaseCreateComponent implements OnInit {
  private readonly apiService = inject(ApiService);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);

  /** Editor.js untuk field Description (menggantikan textarea). */
  @ViewChild('descriptionEditor') private descriptionEditor?: EditorContentComponent;

  saving = false;
  loadingOptions = false;
  errorMessage = '';

  /** Draft JSON Editor.js description (dikirim sebagai `descriptionJson`). */
  descriptionJson: any = null;
  /** true selama upload gambar description berjalan → tombol Create dikunci. */
  descriptionUploading = false;

  projects: any[] = [];
  ticketSeverities: any[] = [];
  allTicketCategories: any[] = [];
  ticketCategories: any[] = [];
  assignUsers: any[] = [];
  modules: any[] = [];
  selectedProductName = '';

  ticketBased = false;
  clientBalance: number = 0;
  balanceWarning: string = '';

  /** Durasi SLA severity terpilih dalam jam (kolom `duration` pada ticket_severity). */
  addHour: number = 0;

  /** Offset default target completion dihitung dari waktu submit (menit). */
  private readonly targetCompletionOffsetMinutes = 50;

  formModel: CaseCreateForm = this.defaultForm();

  ngOnInit(): void {
    this.loadOptions();
  }

  /** Aksi back wajib memakai history.back() (bukan router.navigate). */
  goBack(): void {
    history.back();
  }

  /**
   * Simpan JSON + teks polos editor. Teks polos ditulis ke `formModel.description`
   * supaya input hidden `required` pada NgForm ikut valid/tidak valid.
   */
  onDescriptionChanged(value: EditorContentValue): void {
    this.descriptionJson = value.json;
    this.formModel.description = value.plainText;
  }

  onDescriptionUploadStateChange(uploading: boolean): void {
    this.descriptionUploading = uploading;
  }

  loadOptions(): void {
    this.loadingOptions = true;

    this.apiService.get('/client-portal/projects', { status: 1 }).subscribe({
      next: (projectResponse) => {
        // Dropdown Create Case hanya menampilkan project yang End Date-nya
        // belum expired (endDate >= hari ini).
        this.projects = (
          Array.isArray(projectResponse?.data) ? projectResponse.data : []
        ).filter((project: any) => this.isProjectNotExpired(project));

        this.apiService.get('/client-portal/ticket-categories', { presence: 1 }).subscribe({
          next: (categoryResponse) => {
            this.allTicketCategories = Array.isArray(categoryResponse?.data)
              ? categoryResponse.data
              : [];
            this.ticketCategories = [];

            this.apiService
              .get('/client-portal/master/ticket-severities', { presence: 1 })
              .subscribe({
                next: (severityResponse) => {
                  this.ticketSeverities = Array.isArray(severityResponse?.data)
                    ? severityResponse.data
                    : [];
                  this.loadingOptions = false;
                },
                error: () => {
                  this.ticketSeverities = [];
                  this.loadingOptions = false;
                },
              });
          },
          error: () => {
            this.allTicketCategories = [];
            this.ticketCategories = [];
            this.loadingOptions = false;
          },
        });
      },
      error: () => {
        this.projects = [];
        this.allTicketCategories = [];
        this.ticketCategories = [];
        this.ticketSeverities = [];
        this.loadingOptions = false;
      },
    });
  }

  onProjectChanged(): void {
    // cari project index berdasarkan this.formModel.projectId dari array this.projects
    const projectIndex = this.projects.findIndex(
      (project) => String(project?.id) === String(this.formModel.projectId),
    );

    if (projectIndex >= 0 && this.projects[projectIndex].ticketBased == 1) {
      this.apiService
        .get('/client-portal/client-ticket/balance/client/' + this.formModel.projectId)
        .subscribe({
          next: (response) => {
            this.clientBalance = response.data?.balance || 0;
            this.balanceWarning = response.data?.note || '';
          },
          error: (error) => {
            console.error('Failed to load project details', error);
          },
        });
    } else {
      this.clientBalance = 1000;
      this.balanceWarning = '';
    }

    const selectedProject = this.projects.find(
      (project) => String(project?.id) === String(this.formModel.projectId),
    );
    this.selectedProductName = selectedProject?.productName || '';
    this.assignUsers = Array.isArray(selectedProject?.users)
      ? selectedProject.users
      : [];
    this.modules = Array.isArray(selectedProject?.modules)
      ? selectedProject.modules
      : [];
    this.formModel.productChildId = '';

    const parentCategoryId = selectedProject?.ticketCategoriesParentId;

    if (!parentCategoryId) {
      this.ticketCategories = [];
      this.formModel.ticketCategoryId = '';
      this.formModel.assignTo = '';
      return;
    }

    const parentCategory = this.allTicketCategories.find(
      (category) => String(category?.id) === String(parentCategoryId),
    );
    const children = Array.isArray(parentCategory?.children)
      ? parentCategory.children
      : [];

    this.ticketCategories = children;
    this.formModel.ticketCategoryId = '';
    this.formModel.assignTo = '';
  }

  async submitCreate(form: NgForm): Promise<void> {
    if (this.saving) {
      return;
    }

    // Tunggu upload gambar selesai: blok Image belum memuat URL server.
    if (this.descriptionUploading || this.descriptionEditor?.uploadingImages) {
      this.errorMessage = 'Please wait until the image upload finishes.';
      return;
    }

    // Ambil isi editor langsung (bukan hanya hasil event debounce) supaya
    // ketikan terakhir tidak hilang saat user langsung menekan Create Case.
    const description = this.descriptionEditor
      ? await this.descriptionEditor.getContent()
      : { json: null, plainText: '', hasContent: false };

    this.descriptionJson = description.json;
    this.formModel.description = description.plainText;

    if (!description.hasContent) {
      this.errorMessage = 'Description is required.';
      return;
    }

    if (form.invalid || this.saving) {
      return;
    }

    const submitBy = this.resolveSubmitBy();

    if (!submitBy) {
      this.errorMessage = 'User session not found. Please log in again.';
      return;
    }

    // Project list sudah membawa `users` (project_users) dan `modules`,
    // jadi tidak perlu memanggil /client-portal/projects/:id lagi.
    const project = this.projects.find(
      (item: any) => String(item?.id) === String(this.formModel.projectId),
    );

    if (!project) {
      this.errorMessage =
        'Selected project is not available. Please choose another project.';
      return;
    }

    const projectUsers = Array.isArray(project?.users) ? project.users : [];
    const assignee =
      projectUsers.find(
        (user: any) => user?.asManager === true || Number(user?.asManager) === 1,
      ) || projectUsers[0];

    if (!assignee?.id) {
      this.errorMessage =
        'No PIC is assigned to this project. Please contact your administrator.';
      return;
    }

    this.addHour =
      Number(
        this.ticketSeverities.find(
          (severity: any) =>
            String(severity?.id) === String(this.formModel.severityId),
        )?.duration,
      ) || 0;

    // Backend menyimpan DATETIME MySQL: 'YYYY-MM-DD HH:mm:ss'.
    const now = new Date();
    const submitDate = this.toMySqlDateTime(now, this.formModel.submitDate);
    const submitDateValue = new Date(submitDate.replace(' ', 'T'));

    // deadlineDateTime = submitDate + durasi severity.
    const deadlineDateTime = this.toMySqlDateTime(
      this.addHours(submitDateValue, this.addHour),
    );

    // targetCompletionDate = submitDate + 50 menit (default awal).
    const targetCompletionDate = this.toMySqlDateTime(
      this.addHours(
        submitDateValue,
        this.targetCompletionOffsetMinutes / 60,
      ),
    );

    const payload: any = {
      title: this.formModel.title.trim(),
      // `description` = teks polos (fallback); server me-render `descriptionJson`
      // menjadi HTML publish + sanitize (pola rich content `ng18`).
      description: description.plainText,
      descriptionJson: description.json,
      projectId: this.formModel.projectId,
      submitBy,
      submitDate,
      targetCompletionDate,
      deadlineDateTime,
      ticketStatusId: Number(this.formModel.ticketStatusId) || 1,
      ticketCategoryId: this.formModel.ticketCategoryId
        ? Number(this.formModel.ticketCategoryId)
        : null,
      severityId: this.formModel.severityId
        ? Number(this.formModel.severityId)
        : null,
      productChildId: this.formModel.productChildId
        ? Number(this.formModel.productChildId)
        : null,
      assignTo: String(assignee.id),
    };

    this.saving = true;
    this.errorMessage = '';

    this.apiService.post('/client-portal/cases', payload).subscribe({
      next: () => {
        this.saving = false;
        // Kembali ke list case sambil membawa pesan sukses (dibaca dari
        // router state oleh `case-list`).
        void this.router.navigate(['/cases'], {
          state: { successMessage: 'Case created successfully.' },
        });
      },
      error: (error) => {
        this.saving = false;
        this.errorMessage = error?.error?.message || 'Failed to create case.';
      },
    });
  }


  /**
   * Ticket severity duration from API is stored in hours.
   * Converts it into a readable label, e.g. 120 -> "5 Days", 4 -> "4 Hours",
   * 30 -> "1 Day 6 Hours".
   */
  severityDurationLabel(duration: number | string | null | undefined): string {
    const totalHours = Number(duration);

    if (!Number.isFinite(totalHours) || totalHours <= 0) {
      return '-';
    }

    const days = Math.floor(totalHours / 24);
    const hours = totalHours - days * 24;
    const parts: string[] = [];

    if (days > 0) {
      parts.push(`${days} ${days === 1 ? 'Day' : 'Days'}`);
    }

    if (hours > 0) {
      parts.push(`${hours} ${hours === 1 ? 'Hour' : 'Hours'}`);
    }

    return parts.join(' ');
  }

  /** Gabungkan tanggal (opsional 'YYYY-MM-DD') dengan jam dari `value`. */
  private toMySqlDateTime(value: Date, dateOnly?: string): string {
    const pickedDate = String(dateOnly || '').trim() || this.toDateValue(value);

    return `${pickedDate} ${this.toTimeValue(value)}`;
  }

  private toDateValue(value: Date): string {
    return `${value.getFullYear()}-${this.pad2(value.getMonth() + 1)}-${this.pad2(value.getDate())}`;
  }

  private toTimeValue(value: Date): string {
    return `${this.pad2(value.getHours())}:${this.pad2(value.getMinutes())}:${this.pad2(value.getSeconds())}`;
  }

  private pad2(value: number): string {
    return String(value).padStart(2, '0');
  }

  /**
   * Project dianggap masih berlaku selama `endDate` belum lewat; hari ini masih
   * dihitung valid (`endDate >= hari ini`). Project tanpa `endDate` valid
   * dianggap tidak expired karena tidak punya tanggal berakhir.
   */
  private isProjectNotExpired(project: any): boolean {
    const endDate = this.toApiDateKey(project?.endDate);

    if (!endDate) {
      return true;
    }

    return endDate >= this.todayDateKey();
  }

  /** Ambil bagian tanggal 'YYYY-MM-DD' dari nilai date/datetime API. */
  private toApiDateKey(value: any): string {
    const raw = String(value ?? '').trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);

    return match ? `${match[1]}-${match[2]}-${match[3]}` : '';
  }

  /** Tanggal hari ini (zona waktu lokal) dalam format 'YYYY-MM-DD'. */
  private todayDateKey(): string {
    const now = new Date();

    return `${now.getFullYear()}-${this.pad2(now.getMonth() + 1)}-${this.pad2(now.getDate())}`;
  }

  private addHours(value: Date, hours: number): Date {
    return new Date(value.getTime() + hours * 60 * 60 * 1000);
  }

  private resolveSubmitBy(): string {
    const currentUser = this.authService.currentUser;

    if (currentUser?.id) {
      return String(currentUser.id);
    }

    const tokenPayload = this.authService.decodeToken();

    if (tokenPayload?.['id']) {
      return String(tokenPayload['id']);
    }

    return '';
  }

  private defaultForm(): CaseCreateForm {
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    return {
      title: '',
      description: '',
      projectId: '',
      assignTo: '',
      submitDate: date,
      targetCompletionDate: date,
      ticketStatusId: '1',
      ticketCategoryId: '',
      severityId: '',
      deadlineDateTime: '',
      productChildId: '',
    };
  }
}

