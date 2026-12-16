using ChatApp.Contracts.Models;
using ChatApp.Contracts.Responses;
using System;
using System.Text.Json;
using System.Text.Json.Nodes;
using Xunit;

namespace ChatApp.Tests.Responses;

public class AIChatCompletionDeltaTests
{
    [Fact]
    public void An_agents_chunk_carries_its_content_role_and_agent_name()
    {
        var delta = new AIChatCompletionDelta(new AIChatMessageDelta
        {
            Role = AIChatRole.Assistant,
            Content = "Hello",
            Context = new AIChatAgentInfo("Writer"),
        });

        AssertJson(
            """{"delta":{"role":"assistant","content":"Hello","context":{"name":"Writer"}}}""",
            delta);
    }

    [Fact]
    public void Absent_contexts_and_session_state_are_left_out()
    {
        var delta = new AIChatCompletionDelta(new AIChatMessageDelta
        {
            Role = AIChatRole.System,
            Content = "Error",
        });

        AssertJson("""{"delta":{"role":"system","content":"Error"}}""", delta);
    }

    [Fact]
    public void Session_state_and_context_sit_beside_the_delta()
    {
        var delta = new AIChatCompletionDelta(new AIChatMessageDelta
        {
            Role = AIChatRole.Assistant,
            Content = "Hello",
        })
        {
            SessionState = "session-1",
            Context = BinaryData.FromString("abc"),
        };

        // Binary data travels as base64: "abc" is "YWJj"
        AssertJson(
            """{"delta":{"role":"assistant","content":"Hello"},"sessionState":"session-1","context":"YWJj"}""",
            delta);
    }

    [Theory]
    [InlineData(AIChatRole.System, "system")]
    [InlineData(AIChatRole.Assistant, "assistant")]
    [InlineData(AIChatRole.User, "user")]
    public void Roles_are_written_as_lower_case_names(AIChatRole role, string expectedRole)
    {
        var delta = new AIChatCompletionDelta(new AIChatMessageDelta { Role = role, Content = "Hello" });

        AssertJson($$$"""{"delta":{"role":"{{{expectedRole}}}","content":"Hello"}}""", delta);
    }

    // Serializes with the default options, as ChatController does. Member order does not matter.
    private static void AssertJson(string expected, AIChatCompletionDelta delta)
    {
        var actual = JsonSerializer.Serialize(delta);

        Assert.True(
            JsonNode.DeepEquals(JsonNode.Parse(expected), JsonNode.Parse(actual)),
            $"Expected: {expected}{Environment.NewLine}Actual:   {actual}");
    }
}
