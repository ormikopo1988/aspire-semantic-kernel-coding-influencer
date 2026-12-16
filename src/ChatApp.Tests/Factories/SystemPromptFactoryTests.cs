using ChatApp.Infrastructure.Factories;
using ChatApp.Infrastructure.Models;
using System;
using Xunit;

namespace ChatApp.Tests.Factories;

public class SystemPromptFactoryTests
{
    [Theory]
    [InlineData(AgentType.Researcher, "Researcher")]
    [InlineData(AgentType.InternalKnowledge, "InternalKnowledge")]
    [InlineData(AgentType.Writer, "Planted")]
    [InlineData(AgentType.Editor, "Editor")]
    public void GetAgentName_returns_the_name_of_each_agent(AgentType agentType, string expectedName)
    {
        Assert.Equal(expectedName, SystemPromptFactory.GetAgentName(agentType));
    }

    [Fact]
    public void GetAgentName_refuses_an_unknown_agent()
    {
        Assert.Throws<ArgumentOutOfRangeException>(
            () => SystemPromptFactory.GetAgentName((AgentType)99));
    }
}
