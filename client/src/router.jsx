import { lazy, Suspense } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/ProtectedRoute.jsx';

const Login = lazy(() => import('./pages/Login.jsx'));
const Register = lazy(() => import('./pages/Register.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Room = lazy(() => import('./pages/Room.jsx'));
const Snippets = lazy(() => import('./pages/Snippets.jsx'));
const PublicSnippet = lazy(() => import('./pages/PublicSnippet.jsx'));
const NotFound = lazy(() => import('./pages/NotFound.jsx'));

const routeFallback = (
  <div
    style={{
      minHeight: '100dvh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '24px',
    }}
  >
    <div
      className="glass-strong"
      style={{
        padding: '24px 32px',
        borderRadius: '18px',
        textAlign: 'center',
        fontSize: '0.875rem',
        fontWeight: '600',
        color: 'var(--text-secondary)',
      }}
    >
      Loading view...
    </div>
  </div>
);

const withSuspense = (element) => (
  <Suspense fallback={routeFallback}>{element}</Suspense>
);

export const router = createBrowserRouter([
  {
    path: '/login',
    element: withSuspense(<Login />),
  },
  {
    path: '/register',
    element: withSuspense(<Register />),
  },
  {
    path: '/',
    element: (
      <ProtectedRoute>
        {withSuspense(<Dashboard />)}
      </ProtectedRoute>
    ),
  },
  {
    path: '/snippets',
    element: (
      <ProtectedRoute>
        {withSuspense(<Snippets />)}
      </ProtectedRoute>
    ),
  },
  {
    path: '/room/:slug',
    element: (
      <ProtectedRoute>
        {withSuspense(<Room />)}
      </ProtectedRoute>
    ),
  },
  {
    path: '/s/:shareToken',
    element: withSuspense(<PublicSnippet />),
  },
  {
    path: '*',
    element: withSuspense(<NotFound />),
  },
]);
