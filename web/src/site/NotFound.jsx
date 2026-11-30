import { Link } from 'react-router-dom';
import { useTitle } from './shared.jsx';
import { SearchBox } from './Layout.jsx';

export default function NotFound() {
  useTitle('Page not found');
  return (
    <>
      <h1 className="page-title">This page isn't here</h1>
      <p className="lede">The link may be old. Search for the emcee or battle instead, or go to the <Link to="/">home page</Link>.</p>
      <SearchBox big />
    </>
  );
}
