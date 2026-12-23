import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth.guard';
import { loginGuard } from './core/guards/login.guard';
import { LoginComponent } from './features/auth/login/login.component';
import { CaseCreateComponent } from './features/cases/case-create/case-create.component';
import { CaseDetailComponent } from './features/cases/cases-detail/case-detail.component';
import { CaseListComponent } from './features/cases/case-list.component';
import { CasesHistoryComponent } from './features/cases-history/cases-history.component';
import { HomeComponent } from './features/home/home.component';
import { ProjectDetailComponent } from './features/projects/project-detail/project-detail.component';
import { ProjectListComponent } from './features/projects/project-list.component';
import { ProjectReportComponent } from './features/projects/project-report/project-report.component';
import { ProfileComponent } from './features/profile/profile.component';
import { ClientLayoutComponent } from './layout/client-layout.component';
import { RateComponent } from './features/rate/rate.component';
import { CrHistoryComponent } from './features/cr-history/cr-history.component';
import { CrDetailComponent } from './features/cr/cr-detail/cr-detail.component';
import { CrComponent } from './features/cr/cr.component';

export const routes: Routes = [
  {
    path: 'login',
    component: LoginComponent,
    canActivate: [loginGuard],
  },
  // Report project dibuka di tab baru TANPA navbar client (blank layout),
  // sama seperti halaman report admin (ng18) dan harus di atas route `path: ''`
  // (ClientLayout) agar tidak tertangkap layout.
  {
    path: 'projects/:id/report',
    component: ProjectReportComponent,
    canActivate: [authGuard],
    title: 'Project Report',
  },
  {
    path: '',
    component: ClientLayoutComponent,
    canActivate: [authGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'home',
        component: HomeComponent,
      },
      {
        path: 'cases',
        component: CaseListComponent,
      },

      {
        path: 'cases-history',
        component: CasesHistoryComponent,
      },
      // Create Case punya halaman sendiri (bukan modal di list). Route ini
      // WAJIB di atas `cases/:id` agar tidak ditangkap sebagai id case.
      {
        path: 'cases/create',
        component: CaseCreateComponent,
      },
      {
        path: 'cases/:id',
        component: CaseDetailComponent,
      },

      {
        path: 'cr',
        component: CrComponent,
      },
      {
        path: 'cr-history',
        component: CrHistoryComponent,
      },
      {
        path: 'cr/:id',
        component: CrDetailComponent,
      },

      {
        path: 'projects',
        component: ProjectListComponent,
      },
      {
        path: 'projects/:id',
        component: ProjectDetailComponent,
      },
      {
        path: 'profile',
        component: ProfileComponent,
      },

      // Add more routes here as needed
    ],
  },
  {
    path: '**',
    redirectTo: 'home',
  },
];
