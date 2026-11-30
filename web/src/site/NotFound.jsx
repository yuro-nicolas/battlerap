import { Link } from 'react-router-dom';
import { useTitle } from './shared.jsx';
import { SearchBox } from './Layout.jsx';

export default function NotFound() {
  useTitle('Page not found');
  return (
    <div className="stack narrow-top">
      <header className="page-head">
        <h1 className="page-title">This page isn't here</h1>
        <p className="count-line">The link may be old. Search for the emcee or battle, or go back <Link to="/">home</Link>.</p>
      </header>
      <SearchBox big />
    </div>
  );
}
