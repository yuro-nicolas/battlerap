import { Link } from 'react-router-dom';
import { useTitle } from './shared.jsx';

export default function About() {
  useTitle('About');
  return (
    <article className="about-page narrow-top">
      <h1 className="page-title">About Battlerap</h1>
      <p className="about-lede">
        An independent, fan-run archive of Philippine battle rap: every battle from the leagues’ YouTube channels,
        every emcee’s full history, champions, brackets and events, in one place.
      </p>

      <section>
        <h2>Where the battles come from</h2>
        <p>
          Videos play straight from each league’s own YouTube channel, so every view counts for the league.
          Battlerap doesn’t host or download any video. New uploads are picked up automatically, and the names are
          read from the video titles. Fans can also <Link to="/submit">send a missing battle</Link>.
        </p>
      </section>

      <section>
        <h2>Results and records</h2>
        <p>
          A result only appears with a source, usually the battle video itself, where the judges announce the winner.
          Win–loss records count one-on-one battles only; Royal Rumbles and Dos por Dos are left out.
          If something is wrong, there’s a “Report a problem” link on every battle and a “Fix this name” link on every profile.
        </p>
      </section>

      <section>
        <h2>Not affiliated with any league</h2>
        <p>
          Battlerap isn’t run by FlipTop, Motus, Sunugan or any other league. League names, logos and videos belong to
          their owners.
        </p>
      </section>

      <section id="removal">
        <h2>Asking for a removal</h2>
        <p>
          If you’re a league, an emcee or a photographer and want a photo, a profile detail or a listing taken down,
          send a request and it will be handled by hand.
        </p>
        <p><Link className="btn primary small" to="/submit?type=removal">Request a removal</Link></p>
      </section>

      <section>
        <h2>Privacy</h2>
        <p>
          There are no accounts and no tracking. When you send something through the site, your internet address isn’t
          saved; only a scrambled code is kept for a day to stop spam. Videos use YouTube’s privacy-enhanced player,
          and the map uses OpenStreetMap data with CARTO map tiles.
        </p>
      </section>
    </article>
  );
}
