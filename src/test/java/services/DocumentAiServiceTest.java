package services;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import models.DocumentAiModels.BatchStatus;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.ClientHttpResponse;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientException;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Properties;
import java.util.List;
import java.util.ArrayList;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class DocumentAiServiceTest {
	@TempDir Path temporary;

	@Test
	void dismissalAndDeletionUseDifferentStoreScopedRoutes() {
		var requests = new ArrayList<String>();
		var rest = new RestTemplate();
		rest.getInterceptors().add((request, body, execution) -> {
			assertEquals("storeId=7", request.getURI().getQuery());
			requests.add(request.getMethod() + " " + request.getURI().getPath());
			return jsonResponse(HttpStatus.NO_CONTENT, "");
		});
		var properties = new Properties();
		properties.setProperty("api.base.url", "https://example.invalid");
		var service = new DocumentAiService(rest, properties);

		service.dismiss(17, 7);
		service.dismissDocument(25, 7);
		service.deleteBatch(17, 7);
		service.deleteDocument(25, 7);

		assertEquals(List.of("POST /document-ai/review-batches/17/dismiss",
				"POST /document-ai/review-documents/25/dismiss", "DELETE /document-ai/review-batches/17",
				"DELETE /document-ai/review-documents/25"), requests);
	}

	@Test
	void statementComparisonUsesTheStoreScopedEnteredScanEndpoint() {
		var rest = new RestTemplate();
		rest.getInterceptors().add((request, body, execution) -> {
			assertEquals(HttpMethod.GET, request.getMethod());
			assertEquals("/document-ai/review-batches/17/statement-comparison", request.getURI().getPath());
			assertEquals("storeId=7", request.getURI().getQuery());
			return jsonResponse(HttpStatus.OK, "{\"enteredRows\":[{\"sourceFile\":\"credit.pdf\",\"supplierName\":\"Supplier\","
					+ "\"invoiceNo\":\"C1\",\"invoiceDate\":\"2026-09-30\",\"documentType\":\"CREDIT\",\"amountCents\":-2500}],\"pendingDocuments\":2}");
		});
		var properties = new Properties(); properties.setProperty("api.base.url", "https://example.invalid");
		var comparison = new DocumentAiService(rest, properties).statementComparison(17, 7);
		assertEquals(2, comparison.pendingDocuments());
		assertEquals(-2500, comparison.enteredRows().getFirst().amountCents());
		assertEquals("credit.pdf", comparison.enteredRows().getFirst().sourceFile());
	}

	@ParameterizedTest
	@CsvSource({"true", "false"})
	void statementCompletionSendsInvoiceEditsAndSelectionsAndConfirmsATimedOutCommit(boolean timeout) throws Exception {
		var requests = new ArrayList<String>();
		var rest = new RestTemplate();
		rest.getInterceptors().add((request, body, execution) -> {
			requests.add(request.getMethod() + " " + request.getURI().getPath());
			if (request.getMethod() == HttpMethod.POST) {
				assertTrue(request.getURI().getPath().endsWith("/complete-statement"));
				var json = new com.fasterxml.jackson.databind.ObjectMapper().readTree(body);
				assertEquals(7, json.path("edits").get(0).path("original").path("documentId").asLong());
				assertEquals(2, json.path("edits").get(0).path("original").path("rowIndex").asInt());
				assertEquals(-13550, json.path("edits").get(0).path("amountCents").asLong());
				assertEquals("corrected", json.path("edits").get(0).path("notes").asText());
				var selection = json.path("selections").get(0);
				assertEquals(101, selection.path("statementDocumentId").asLong());
				assertEquals(3, selection.path("statementRowIndex").asInt());
				assertEquals("C1", selection.path("invoice").path("values").path("invoiceNo").asText());
				assertEquals(-12000, selection.path("statementValues").path("amountCents").asLong());
				if (timeout) throw new ResourceAccessException("Read timed out");
				return jsonResponse(HttpStatus.OK, "{}");
			}
			return jsonResponse(HttpStatus.OK,"{\"batch\":{\"id\":17,\"kind\":\"STATEMENT\",\"status\":\"COMPLETED\"},\"documents\":[]}");
		});
		var date = java.time.LocalDate.of(2026,9,30);
		var values = new models.ScannedInvoice("credit.pdf","Supplier","C1",date,null,models.ScannedInvoice.DocumentType.CREDIT,-12000,.99);
		var original = new models.DocumentAiModels.StatementInvoice(7,2,values,"old note");
		var edit = new models.DocumentAiModels.StatementInvoiceEdit(original,date,null,-13550L,"corrected");
		var service = new DocumentAiService(rest,new Properties());
		service.completeStatement(17,7,new models.DocumentAiModels.StatementCompletion(List.of(edit),
				List.of(new models.DocumentAiModels.StatementInvoiceSelection(101,3,values,original))));
		assertEquals(timeout ? 2 : 1,requests.size());
	}

	@ParameterizedTest
	@CsvSource({ "0, COMPLETED, true", "409, COMPLETED, true", "502, COMPLETED, true",
			"0, REVIEW_REQUIRED, false", "409, REVIEW_REQUIRED, false", "409, DISMISSED, false",
			"403, COMPLETED, false" })
	void uncertainCompletionOnlySucceedsWhenBackendConfirmsCompleted(int failureStatus, BatchStatus status,
			boolean completed) {
		List<String> requests = new ArrayList<>();
		RestTemplate rest = new RestTemplate();
		rest.getInterceptors().add((request, body, execution) -> {
			assertEquals("storeId=7", request.getURI().getQuery());
			requests.add(request.getMethod() + " " + request.getURI().getPath());
			if (request.getMethod() == HttpMethod.POST) {
				if (failureStatus == 0) throw new ResourceAccessException("Read timed out");
				return jsonResponse(HttpStatus.valueOf(failureStatus), "{}");
			}
			return jsonResponse(HttpStatus.OK, "{\"batch\":{\"id\":17,\"kind\":\"INVOICE_BATCH\",\"status\":\""
					+ status + "\"},\"documents\":[]}");
		});
		var properties = new Properties();
		properties.setProperty("api.base.url", "https://example.invalid");
		var service = new DocumentAiService(rest, properties);
		if (completed) assertDoesNotThrow(() -> service.complete(17, 7, List.of()));
		else assertThrows(RestClientException.class, () -> service.complete(17, 7, List.of()));
		assertEquals(failureStatus == 403
				? List.of("POST /document-ai/review-batches/17/complete")
				: List.of("POST /document-ai/review-batches/17/complete", "GET /document-ai/review-batches/17"), requests);
	}

	@Test
	void failedCompletionStatusLookupPreservesTheOriginalError() {
		var original = new ResourceAccessException("Completion timed out");
		var lookup = new ResourceAccessException("Status lookup failed");
		var rest = new RestTemplate();
		rest.getInterceptors().add((request, body, execution) -> {
			throw request.getMethod() == HttpMethod.POST ? original : lookup;
		});
		var service = new DocumentAiService(rest, new Properties());
		assertSame(original, assertThrows(ResourceAccessException.class, () -> service.complete(17, 7, List.of())));
		assertArrayEquals(new Throwable[] { lookup }, original.getSuppressed());
	}

	private static ClientHttpResponse jsonResponse(HttpStatus status, String json) {
		return new ClientHttpResponse() {
			public HttpStatus getStatusCode() { return status; }
			public String getStatusText() { return status.getReasonPhrase(); }
			public HttpHeaders getHeaders() {
				var headers = new HttpHeaders(); headers.setContentType(MediaType.APPLICATION_JSON); return headers;
			}
			public InputStream getBody() { return new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)); }
			public void close() {}
		};
	}

	@Test
	void streamsPreviewDownloadsWithStoreAndSessionHeadersAndClosesTheResponse() throws Exception {
		byte[] pdf = new byte[32 * 1024];
		AtomicBoolean closed = new AtomicBoolean();
		DocumentAiService service = service(new ByteArrayInputStream(pdf), pdf.length, closed);
		Path destination = temporary.resolve("source.pdf");
		assertTrue(service.downloadPdf(101, 7, destination, Long.MAX_VALUE));
		assertArrayEquals(pdf, Files.readAllBytes(destination));
		assertTrue(closed.get());
	}

	@Test
	void skipsKnownOversizedSourcesBeforeReadingTheirBody() throws Exception {
		AtomicInteger read = new AtomicInteger();
		AtomicBoolean closed = new AtomicBoolean();
		DocumentAiService service = service(countingBody(read), 100_000, closed);
		Path destination = temporary.resolve("source.pdf");
		assertFalse(service.downloadPdf(101, 7, destination, 1024));
		assertEquals(0, read.get());
		assertFalse(Files.exists(destination));
		assertTrue(closed.get());
	}

	@Test
	void limitsSpeculativeDownloadsEvenWithoutAContentLength() throws Exception {
		AtomicInteger read = new AtomicInteger();
		AtomicBoolean closed = new AtomicBoolean();
		DocumentAiService service = service(countingBody(read), -1, closed);
		Path destination = temporary.resolve("source.pdf");
		assertFalse(service.downloadPdf(101, 7, destination, 10_000));
		assertTrue(Files.size(destination) <= 10_000);
		assertTrue(read.get() <= 10_000 + 8192);
		assertTrue(closed.get());
	}

	private static InputStream countingBody(AtomicInteger read) {
		return new InputStream() {
			@Override public int read() { read.incrementAndGet(); return 0; }
			@Override public int read(byte[] buffer, int offset, int length) {
				read.addAndGet(length);
				return length;
			}
		};
	}

	private static DocumentAiService service(InputStream body, long contentLength, AtomicBoolean closed) {
		RestTemplate rest = new RestTemplate();
		rest.getInterceptors().add((request, requestBody, execution) -> {
			assertEquals(HttpMethod.GET, request.getMethod());
			assertEquals("/document-ai/review-documents/101/pdf", request.getURI().getPath());
			assertEquals("storeId=7", request.getURI().getQuery());
			assertEquals("Bearer test-token", request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION));
			assertEquals(UserService.getDocumentAiSession(), request.getHeaders().getFirst("X-Alpha-Session"));
			return new ClientHttpResponse() {
				public HttpStatus getStatusCode() { return HttpStatus.OK; }
				public String getStatusText() { return "OK"; }
				public HttpHeaders getHeaders() {
					HttpHeaders headers = new HttpHeaders();
					headers.setContentType(MediaType.APPLICATION_PDF);
					if (contentLength >= 0) headers.setContentLength(contentLength);
					return headers;
				}
				public InputStream getBody() { return body; }
				public void close() { closed.set(true); }
			};
		});
		Properties properties = new Properties();
		properties.setProperty("api.base.url", "https://example.invalid/");
		properties.setProperty("api.token", "test-token");
		return new DocumentAiService(rest, properties);
	}
}
