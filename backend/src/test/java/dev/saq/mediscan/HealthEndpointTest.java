package dev.saq.mediscan;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.health.actuate.endpoint.HealthEndpointGroups;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import dev.saq.mediscan.support.PostgresTestBase;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * {@code GET /actuator/health} (contract section 7).
 *
 * <p>Also the suite's context-load test: if any bean, migration or configuration binding is
 * broken, this fails first and with the clearest message.
 *
 * <p>The client calls this on page load to wake the backend, so it has to work for an
 * anonymous caller - which is the easiest thing in the world to break by tightening the
 * filter chain.
 */
class HealthEndpointTest extends PostgresTestBase {

	@Autowired
	MockMvc mockMvc;

	@Autowired
	ObjectMapper objectMapper;

	@Autowired
	HealthEndpointGroups healthGroups;

	@Test
	@DisplayName("is public and reports UP")
	void reportsUp() throws Exception {
		MvcResult result = mockMvc.perform(get("/actuator/health")).andReturn();

		assertThat(result.getResponse().getStatus()).isEqualTo(200);

		JsonNode body = objectMapper.readTree(result.getResponse().getContentAsString());
		assertThat(body.get("status").asString()).isEqualTo("UP");
	}

	@Test
	@DisplayName("the liveness group is public and reports UP")
	void livenessReportsUp() throws Exception {
		// The container's HEALTHCHECK calls this, with no credential, every 30 seconds for as
		// long as the container runs. SecurityConfig has to permit it explicitly: the rule for
		// /actuator/health is an exact path match and does not cover the group paths.
		MvcResult result = mockMvc.perform(get("/actuator/health/liveness")).andReturn();

		assertThat(result.getResponse().getStatus()).isEqualTo(200);

		JsonNode body = objectMapper.readTree(result.getResponse().getContentAsString());
		assertThat(body.get("status").asString()).isEqualTo("UP");
	}

	@Test
	@DisplayName("liveness answers without the database, and /actuator/health still reports it")
	void livenessExcludesTheDatabase() {
		// This is the whole reason the group exists. Neon's free compute suspends after five
		// idle minutes, and a healthcheck on a database-backed endpoint every 30 seconds is
		// 2,880 queries a day - the database would never sleep and the plan's 100
		// compute-hours would be gone (docs/plan.md 11, P4).
		assertThat(healthGroups.getNames()).contains("liveness");

		assertThat(healthGroups.get("liveness").isMember("db"))
				.as("the liveness group must not include the database")
				.isFalse();
		assertThat(healthGroups.get("liveness").isMember("livenessState"))
				.as("liveness should be the application's own liveness state")
				.isTrue();

		// And the contract is unchanged: /actuator/health is still the one that knows whether
		// the database is reachable, and answers 503 when it is not (contract section 7).
		assertThat(healthGroups.getPrimary().isMember("db"))
				.as("/actuator/health must still report the database")
				.isTrue();
	}

	@Test
	@DisplayName("no other actuator endpoint is exposed")
	void otherEndpointsNotExposed() throws Exception {
		// management.endpoints.web.exposure.include is health only. env and beans would leak
		// configuration, including which variables are set.
		for (String endpoint : new String[] { "/actuator/env", "/actuator/beans", "/actuator/metrics" }) {
			int status = mockMvc.perform(get(endpoint)).andReturn().getResponse().getStatus();
			assertThat(status)
					.as("%s must not be served", endpoint)
					.isNotEqualTo(200);
		}
	}
}
