import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/services/api.service';

/**
 * List case terbuka milik client. Form Create Case sekarang punya halaman
 * sendiri (`case-create`, route `cases/create`), jadi tidak ada modal lagi
 * di komponen ini.
 */
@Component({
  selector: 'app-case-list',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './case-list.component.html',
  styleUrl: './case-list.component.css',
})
export class CaseListComponent implements OnInit {
  private readonly apiService = inject(ApiService);
  private readonly router = inject(Router);

  rows: any[] = [];
  closedRows: any[] = [];
  loading = false;
  errorMessage = '';
  successMessage = '';

  keyword = '';
  selectedStatus = '';

  ngOnInit(): void {
    // Pesan sukses dari halaman `case-create` dikirim lewat router state.
    const state = history.state as { successMessage?: string } | null;

    if (state?.successMessage) {
      this.successMessage = state.successMessage;
    }

    this.loadCases();
  }

  loadCases(): void {
    this.loading = true;
    this.errorMessage = '';

    const query: any = {};

    if (this.keyword.trim()) {
      query.keyword = this.keyword.trim();
    }

    if (this.selectedStatus !== '') {
      query.ticketStatusId = this.selectedStatus;
    }

    this.apiService.get('/client-portal/cases', query).subscribe({
      next: (response) => {
        this.loading = false;
        this.rows = Array.isArray(response?.data) ? response.data : [];
        //  this.loadCasesClosed();
      },
      error: (error) => {
        this.loading = false;
        this.rows = [];
        this.errorMessage =
          error?.error?.message || 'Failed to load cases list.';
      },
    });
  }

  loadCasesClosed(): void {
    this.loading = true;
    this.errorMessage = '';

    const query: any = {};

    if (this.keyword.trim()) {
      query.keyword = this.keyword.trim();
    }

    if (this.selectedStatus !== '') {
      query.ticketStatusId = this.selectedStatus;
    }

    this.apiService.get('/client-portal/cases/closed', query).subscribe({
      next: (response) => {
        this.loading = false;
        this.closedRows = Array.isArray(response?.data) ? response.data : [];

        //saya mau gambungakn array this.row dengan this.closedRows
        this.rows = [...this.rows, ...this.closedRows];
      },
      error: (error) => {
        this.loading = false;
        this.closedRows = [];
        this.errorMessage =
          error?.error?.message || 'Failed to load cases list.';
      },
    });
  }

  resetFilters(): void {
    this.keyword = '';
    this.selectedStatus = '';

    this.loadCases();
    this.loadCasesClosed();
  }

  trackByCase(_: number, row: any): string {
    return String(row?.id || row?.crNoRef || _);
  }

  openDetail(row: any): void {
    const id = String(row?.id || '').trim();

    if (!id) {
      return;
    }

    void this.router.navigate(['/cases', id]);
  }
}
