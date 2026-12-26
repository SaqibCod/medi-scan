package dev.saq.mediscan.session;

import java.io.IOException;
import java.util.List;
import java.util.Optional;

import org.springframework.http.HttpHeaders;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Authenticates guest callers from the {@code X-Session-Token} header.
 *
 * <p>Follows the decision tree in {@code docs/dataflow.md} section 3.6:
 *
 * <ul>
 * <li>An {@code Authorization} header present - leave the context alone. A bearer token is
 * the stronger credential and wins, and validating it is the resource server's job
 * (phase 6).</li>
 * <li>No {@code Authorization}, a valid {@code X-Session-Token} - authenticate as
 * {@link GuestPrincipal} with {@code ROLE_GUEST}.</li>
 * <li>No {@code Authorization}, a missing, unknown or expired session token - leave the
 * request anonymous. {@code ProblemAuthenticationEntryPoint} turns that into
 * {@code 401 SESSION_INVALID} if the route needs a credential.</li>
 * </ul>
 *
 * <p>The filter never rejects a request itself. Deciding which routes need a credential
 * belongs to the filter chain's authorization rules, in one place, not spread across filters.
 *
 * <p>Deliberately not a {@code @Component}: Spring Boot auto-registers any {@code Filter}
 * bean against every request, which would run this twice. {@code SecurityConfig} constructs
 * it and places it in the chain instead.
 */
public class GuestAuthFilter extends OncePerRequestFilter {

	public static final String HEADER = "X-Session-Token";

	/**
	 * Guests get this authority; it is not a user {@code role} in the sign-in sense.
	 *
	 * <p>Public because the access-denied handler keys on it to tell a guest who needs to
	 * sign in ({@code 401 AUTH_REQUIRED}) from a user who lacks a role
	 * ({@code 403 FORBIDDEN}). One definition, so the two cannot drift apart.
	 */
	public static final String GUEST_AUTHORITY = "ROLE_GUEST";

	private final SessionService sessionService;

	public GuestAuthFilter(SessionService sessionService) {
		this.sessionService = sessionService;
	}

	/**
	 * Resolves a guest token when one was sent, and otherwise does nothing at all.
	 *
	 * <p><strong>The null check on the header is not a micro-optimisation.</strong>
	 * {@code findActive} guards a null token itself and returns empty without querying - but
	 * it is {@code @Transactional}, so the proxy has already opened a transaction and
	 * Hibernate has already taken a connection from the pool by the time that guard runs.
	 * Calling it unconditionally therefore put a database round trip on <em>every anonymous
	 * request</em>, including {@code /actuator/health} and the container's own healthcheck.
	 *
	 * <p>Two things that cost, found by running the real image with the database stopped
	 * (phase 8):
	 *
	 * <ul>
	 * <li><strong>It would have kept production's database awake for ever.</strong> The
	 * healthcheck runs every 30 seconds, and a scale-to-zero database suspends after five
	 * idle minutes. A transaction on each of those checks is 2,880 wake-ups a day - about 180
	 * compute-hours a month against a plan that allows 100 (docs/plan.md 11, P4). Giving the
	 * healthcheck a liveness endpoint that excludes the {@code db} health contributor does not
	 * help on its own, because the query was in the filter chain, not in the endpoint.</li>
	 * <li><strong>It broke the health contract when the database was down.</strong>
	 * {@code GET /actuator/health} is specified to answer {@code 503 DOWN} (contract 7), and
	 * the client keys its "starting up" message on it. Instead the filter's transaction timed
	 * out and the request came back {@code 401 AUTH_REQUIRED} - an authentication error on a
	 * public endpoint that takes no credential.</li>
	 * </ul>
	 *
	 * <p>The outcome for a caller is unchanged either way: no token means no guest
	 * authentication, so the request continues anonymous exactly as before.
	 */
	@Override
	protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
			FilterChain chain) throws ServletException, IOException {

		String token = request.getHeader(HEADER);

		if (token != null && shouldAuthenticateAsGuest(request)) {
			Optional<Session> session = sessionService.findActive(token);

			// An unknown or expired token authenticates nothing. It must not fall back to
			// anything else, and it must not be logged - it is a credential.
			session.ifPresent(this::authenticate);
		}

		chain.doFilter(request, response);
	}

	/**
	 * Implements rule 16 of {@code CLAUDE.md}: a request carrying {@code Authorization} never
	 * falls back to the guest token, even when both headers are sent.
	 *
	 * <p>Without this, someone holding an expired access token plus any valid guest token
	 * would silently keep working as a guest, and would see an empty report list instead of
	 * the 401 that tells the client to refresh. In phase 1 there is no bearer support at all,
	 * so a request with an {@code Authorization} header stays anonymous and is rejected -
	 * which is the safe direction. Phase 6's resource server replaces that with the proper
	 * {@code TOKEN_EXPIRED} / {@code TOKEN_INVALID} distinction.
	 */
	private boolean shouldAuthenticateAsGuest(HttpServletRequest request) {
		boolean hasBearer = request.getHeader(HttpHeaders.AUTHORIZATION) != null;
		boolean alreadyAuthenticated = SecurityContextHolder.getContext().getAuthentication() != null;
		return !hasBearer && !alreadyAuthenticated;
	}

	private void authenticate(Session session) {
		GuestPrincipal principal = new GuestPrincipal(session.getId());

		// Credentials are null: the token has already done its job, and holding it in the
		// security context would put it within reach of anything that logs the context.
		UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(
				principal, null, List.of(new SimpleGrantedAuthority(GUEST_AUTHORITY)));

		SecurityContextHolder.getContext().setAuthentication(authentication);
	}
}
