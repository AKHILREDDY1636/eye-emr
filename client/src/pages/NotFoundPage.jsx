import { Link } from 'react-router';

export default function NotFoundPage() {
  return (
    <div className="login-page">
      <section className="card login-card">
        <h1>Page not found</h1>
        <Link className="btn btn-primary" to="/">
          Go home
        </Link>
      </section>
    </div>
  );
}
