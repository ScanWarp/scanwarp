import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import './index.css';
import { AuthProvider } from './contexts/AuthContext';
import { Layout } from './components/Layout';
import { Overview } from './pages/Overview';
import { Monitors } from './pages/Monitors';
import { MonitorDetail } from './pages/MonitorDetail';
import { Events } from './pages/Events';
import { Incidents } from './pages/Incidents';
import { IncidentDetail } from './pages/IncidentDetail';
import { Traces } from './pages/Traces';
import { TraceDetail } from './pages/TraceDetail';
import { Login } from './pages/Login';
import { Onboarding } from './pages/Onboarding';
import { Settings } from './pages/Settings';
import { Usage } from './pages/Usage';
import { StatusPage } from './pages/StatusPage';
import { Stack } from './pages/Stack';
import { Alerts } from './pages/Alerts';
import { Logs } from './pages/Logs';
import { ServiceMap } from './pages/ServiceMap';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/status" element={<StatusPage />} />
          <Route element={<Layout />}>
            <Route path="/" element={<Overview />} />
            <Route path="/stack" element={<Stack />} />
            <Route path="/monitors" element={<Monitors />} />
            <Route path="/monitors/:id" element={<MonitorDetail />} />
            <Route path="/events" element={<Events />} />
            <Route path="/incidents" element={<Incidents />} />
            <Route path="/incidents/:id" element={<IncidentDetail />} />
            <Route path="/traces" element={<Traces />} />
            <Route path="/traces/:traceId" element={<TraceDetail />} />
            <Route path="/service-map" element={<ServiceMap />} />
            <Route path="/alerts" element={<Alerts />} />
            <Route path="/logs" element={<Logs />} />
            <Route path="/onboarding" element={<Onboarding />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/usage" element={<Usage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  </StrictMode>,
);
