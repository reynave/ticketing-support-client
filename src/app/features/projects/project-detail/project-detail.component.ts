import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgbDatepickerModule, NgbDateStruct } from '@ng-bootstrap/ng-bootstrap';
import { ApiService } from '../../../core/services/api.service';

@Component({
  selector: 'app-project-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NgbDatepickerModule],
  templateUrl: './project-detail.component.html',
  styleUrl: './project-detail.component.css',
})
export class ProjectDetailComponent implements OnInit {
  private readonly apiService = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  projectId = '';
  detail: any = null;
  ticketBalances: any[] = [];

  loading = false;
  errorMessage = '';
  loadingBalance = false;

  /**
   * Filter tanggal untuk Generate Project Report (ngbDatepicker).
   * Default mengikuti periode project; fallback 1 bulan terakhir s/d hari ini.
   */
  reportStartDate: NgbDateStruct = this.toDateStruct(this.addMonths(new Date(), -1));
  reportEndDate: NgbDateStruct = this.toDateStruct(new Date());

  reportErrorMessage = '';

  ngOnInit(): void {
    this.projectId = String(this.route.snapshot.paramMap.get('id') || '').trim();

    if (!this.projectId) {
      void this.router.navigateByUrl('/projects');
      return;
    }

    // Ticket balance baru diambil setelah detail project termuat karena
    // card-nya digate oleh `clientId` + `showTicketBalance` milik client.
    this.loadDetail();
  }

  goBack(): void {
    history.back();
  }

  /**
   * Card Ticket Balance hanya boleh tampil bila project punya `clientId`
   * terdaftar (bukan kosong / '0') dan `client.showTicketBalance = 1`
   * (flag diatur dari admin `ng18`).
   */
  get canViewTicketBalance(): boolean {
    if (!this.detail) {
      return false;
    }

    const clientId = String(this.detail?.clientId ?? '').trim();
    const hasClient = clientId !== '' && clientId !== '0';

    return hasClient && Number(this.detail?.showTicketBalance) === 1;
  }

  loadDetail(): void {
    this.loading = true;
    this.errorMessage = '';

    // Filter report hanya diisi otomatis pada load pertama supaya filter yang
    // sudah dipilih user tidak tertimpa saat tombol Refresh diklik.
    const isFirstLoad = !this.detail;

    this.apiService.get(`/client-portal/projects/${this.projectId}`).subscribe({
      next: (response) => {
        this.loading = false;
        this.detail = response?.data || null;

        if (isFirstLoad) {
          this.applyDefaultReportFilter();
        }

        this.loadBalanceIfAllowed();
      },
      error: (error) => {
        this.loading = false;
        this.detail = null;
        this.errorMessage = error?.error?.message || 'Failed to load project detail.';

        // Detail gagal dimuat -> gate tidak bisa dipastikan, jadi data saldo
        // yang tersisa dibersihkan supaya card tidak menampilkan data lama.
        this.ticketBalances = [];
        this.loadingBalance = false;
      },
    });
  }

  /**
   * Ambil mutasi ticket balance hanya bila card-nya boleh tampil; bila tidak
   * (client tidak terdaftar / `showTicketBalance != 1`) list dikosongkan.
   */
  private loadBalanceIfAllowed(): void {
    if (!this.canViewTicketBalance) {
      this.ticketBalances = [];
      this.loadingBalance = false;
      return;
    }

    this.loadTicketBalance();
  }

  loadTicketBalance(): void {
    if (!this.canViewTicketBalance) {
      this.ticketBalances = [];
      this.loadingBalance = false;
      return;
    }

    this.loadingBalance = true;

    this.apiService.get(`/client-portal/ticket-balance/project/${this.projectId}`).subscribe({
      next: (response) => {
        this.loadingBalance = false;
        this.ticketBalances = Array.isArray(response?.data) ? response.data : [];
      },
      error: () => {
        this.loadingBalance = false;
        this.ticketBalances = [];
      },
    });
  }

  /**
   * Buka halaman report project di tab baru (#/projects/:id/report).
   * Halaman report memakai layout kosong (tanpa navbar) dan menampilkan
   * summary + tabel case milik project pada rentang tanggal terpilih.
   */
  openReportTab(): void {
    if (!this.projectId) {
      this.reportErrorMessage = 'Project id is missing in the URL.';
      return;
    }

    if (!this.isReportDateRangeValid()) {
      this.reportErrorMessage = 'Start Date cannot be greater than End Date.';
      return;
    }

    this.reportErrorMessage = '';

    const url = this.router.serializeUrl(
      this.router.createUrlTree(['/projects', this.projectId, 'report'], {
        queryParams: {
          startDate: this.toApiDate(this.reportStartDate),
          endDate: this.toApiDate(this.reportEndDate),
        },
      }),
    );

    // Aplikasi memakai hash routing (<base href="./">), jadi cukup awali '#'.
    // Tanpa flag 'noopener' supaya tab baru boleh menutup dirinya sendiri
    // lewat window.close() (tombol "Close Tab"); origin-nya sama, jadi aman.
    window.open(`#${url}`, '_blank');
  }

  /** Kembalikan filter report ke periode project (fallback: 1 bulan terakhir). */
  resetReportFilter(): void {
    this.applyDefaultReportFilter();
    this.reportErrorMessage = '';
  }

  /** Periode project -> filter report; fallback 1 bulan terakhir s/d hari ini. */
  private applyDefaultReportFilter(): void {
    const projectStart = this.parseApiDate(this.detail?.startDate);
    const projectEnd = this.parseApiDate(this.detail?.endDate);

    this.reportStartDate = projectStart || this.toDateStruct(this.addMonths(new Date(), -1));
    this.reportEndDate = projectEnd || this.toDateStruct(new Date());
  }

  private isReportDateRangeValid(): boolean {
    if (!this.reportStartDate || !this.reportEndDate) {
      return true;
    }

    return this.toDateKey(this.reportStartDate) <= this.toDateKey(this.reportEndDate);
  }

  private addMonths(date: Date, months: number): Date {
    const result = new Date(date);
    result.setMonth(result.getMonth() + months);
    return result;
  }

  /** Tanggal (Date) -> NgbDateStruct untuk ngbDatepicker. */
  private toDateStruct(date: Date): NgbDateStruct {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
    };
  }

  /** Tanggal dari API ("yyyy-mm-dd" / ISO) -> NgbDateStruct. */
  private parseApiDate(value: any): NgbDateStruct | null {
    const raw = String(value ?? '').trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);

    if (!match) {
      return null;
    }

    return {
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3]),
    };
  }

  /** NgbDateStruct -> angka pembanding (yyyymmdd). */
  private toDateKey(value: NgbDateStruct | null): number {
    if (!value) {
      return 0;
    }

    return Number(value.year) * 10000 + Number(value.month) * 100 + Number(value.day);
  }

  /** NgbDateStruct -> string "yyyy-mm-dd" untuk query API. */
  private toApiDate(value: NgbDateStruct | null): string {
    if (!value) {
      return '';
    }

    const year = String(value.year).padStart(4, '0');
    const month = String(value.month).padStart(2, '0');
    const day = String(value.day).padStart(2, '0');

    return `${year}-${month}-${day}`;
  }
}
