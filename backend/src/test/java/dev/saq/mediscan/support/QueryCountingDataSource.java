package dev.saq.mediscan.support;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.concurrent.atomic.AtomicInteger;

import javax.sql.DataSource;

import org.springframework.jdbc.datasource.DelegatingDataSource;

/**
 * Counts {@code prepareStatement} calls on the real connection, to catch an N+1 query
 * regression in a test without mocking the database ({@code backend/CLAUDE.md}, "Testing").
 *
 * <p>Each {@link org.springframework.jdbc.core.simple.JdbcClient} {@code .query()} or
 * {@code .update()} call prepares exactly one statement, so the count is the number of
 * round trips a test's code actually made.
 *
 * <p>It also counts <strong>connection acquisitions</strong>, which is a different question
 * and the one that matters in production. This wraps the pool, so each count is one checkout
 * from HikariCP - and HikariCP revalidates any connection older than half a second as it
 * hands it out, so a checkout is a round trip to the database whether or not a statement
 * follows. That is what wakes a database that suspends itself when idle, which is how
 * production's is configured (docs/plan.md 11, P4).
 *
 * <p>The two counts can disagree, and the gap is the interesting part: a
 * {@code @Transactional} method that short-circuits before running any SQL still takes a
 * connection, because the proxy opens the transaction before the method body decides it has
 * nothing to do. Counting statements alone reports that as free.
 */
public class QueryCountingDataSource extends DelegatingDataSource {

	private final AtomicInteger count = new AtomicInteger();

	private final AtomicInteger connections = new AtomicInteger();

	public QueryCountingDataSource(DataSource target) {
		super(target);
	}

	public void reset() {
		count.set(0);
		connections.set(0);
	}

	public int count() {
		return count.get();
	}

	/** Connections taken from the pool since the last {@link #reset()}. */
	public int connectionCount() {
		return connections.get();
	}

	@Override
	public Connection getConnection() throws SQLException {
		connections.incrementAndGet();
		return wrap(getTargetDataSource().getConnection());
	}

	@Override
	public Connection getConnection(String username, String password) throws SQLException {
		connections.incrementAndGet();
		return wrap(getTargetDataSource().getConnection(username, password));
	}

	private Connection wrap(Connection real) {
		return (Connection) Proxy.newProxyInstance(
				Connection.class.getClassLoader(),
				new Class<?>[] { Connection.class },
				(proxy, method, args) -> {
					if (method.getName().equals("prepareStatement") || method.getName().equals("prepareCall")) {
						count.incrementAndGet();
					}
					try {
						return method.invoke(real, args);
					}
					catch (InvocationTargetException ex) {
						throw ex.getCause();
					}
				});
	}
}
